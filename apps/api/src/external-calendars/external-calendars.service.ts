import {
  addDays,
  CALENDAR_PROBLEMS,
  type CalendarProblem,
  type CreateExternalCalendarRequest,
  dateInZone,
  EXTERNAL_CALENDAR_LIMIT,
  type ExternalCalendarInfo,
  type ExternalEvent,
  type ExternalEventsInfo,
  MINUTES_PER_DAY,
  timeInZone,
} from "@hakerl/shared";
import { Inject, Injectable } from "@nestjs/common";

import { SecretBox, SecretBoxError } from "../ai/secret-box.js";
import { ApiError } from "../common/api-error.js";
import { CheckLimit } from "../common/check-limit.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import type { ExternalCalendar, Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { CalendarFetcher, CalendarFetchError, calendarUrl } from "./calendar-fetcher.js";
import { CalendarUnreadable, readCalendar, type ReadEvent } from "./ics-reader.js";

/** Separates the key of calendars from other uses of APP_SECRET. */
const PURPOSE = "hakerl:external-calendar:v1";
/** A calendar is asked for at most this often. */
const FRESH_MS = 15 * 60_000;
/** What is kept beyond today, so that appointments stay when the next readings fail. */
const DAYS_AHEAD = 7;

interface Who {
  readonly id: string;
  readonly timezone: string;
}

const infoOf = (row: ExternalCalendar): ExternalCalendarInfo => ({
  id: row.id,
  name: row.name,
  host: row.host,
  createdAt: row.createdAt.toISOString(),
  fetchedAt: row.fetchedAt?.toISOString() ?? null,
  problem: CALENDAR_PROBLEMS.find((problem) => problem === row.problem) ?? null,
});

/**
 * Calendars of other programs (F8, spec 4.26): each belongs to one person, who alone
 * sees it and its appointments. They are read only when that person looks at the day, and
 * at most every 15 minutes. The address is a secret and stays sealed on the server.
 */
@Injectable()
export class ExternalCalendarsService {
  private readonly box: SecretBox | null;
  /** Adding makes the server call an address: not more often than a check of a connection. */
  private readonly limit = new CheckLimit();

  constructor(
    private readonly prisma: PrismaService,
    private readonly fetcher: CalendarFetcher,
    private readonly live: LiveEventsService,
    @Inject(ENV) env: Env,
  ) {
    this.box = env.APP_SECRET ? new SecretBox(env.APP_SECRET, PURPOSE) : null;
  }

  async list(who: Who): Promise<ExternalCalendarInfo[]> {
    return (await this.rows(who)).map(infoOf);
  }

  /** Adds a calendar. It is read at once: what cannot be read is not stored. */
  async create(
    who: Who,
    body: CreateExternalCalendarRequest,
    now = new Date(),
  ): Promise<ExternalCalendarInfo> {
    const { box } = this;
    if (!box) {
      throw new ApiError(
        409,
        "CALENDAR_SECRET_MISSING",
        "APP_SECRET is not set on the server; a calendar cannot be stored",
      );
    }
    const full = () =>
      new ApiError(
        409,
        "TOO_MANY_CALENDARS",
        `At most ${String(EXTERNAL_CALENDAR_LIMIT)} calendars per person`,
      );
    if (
      (await this.prisma.externalCalendar.count({ where: { userId: who.id } })) >=
      EXTERNAL_CALENDAR_LIMIT
    ) {
      throw full();
    }
    this.limit.take(who.id);
    let events: ReadEvent[];
    let host: string;
    try {
      host = calendarUrl(body.url).hostname;
      events = await this.read(body.url, who, now);
    } catch (error) {
      throw new ApiError(422, "CALENDAR_NOT_READ", "The calendar could not be read", {
        problem: problemOf(error),
      });
    }
    const row = await this.prisma.$transaction(async (tx) => {
      // One after the other per person: two at once must not pass the limit together.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${who.id}::uuid FOR UPDATE`;
      if (
        (await tx.externalCalendar.count({ where: { userId: who.id } })) >= EXTERNAL_CALENDAR_LIMIT
      ) {
        throw full();
      }
      return tx.externalCalendar.create({
        data: {
          userId: who.id,
          name: body.name,
          urlSealed: box.seal(body.url),
          host,
          events: events as unknown as Prisma.InputJsonValue,
          attemptedAt: now,
          fetchedAt: now,
        },
      });
    });
    this.live.me(who.id);
    return infoOf(row);
  }

  async rename(who: Who, id: string, name: string): Promise<ExternalCalendarInfo> {
    const { count } = await this.prisma.externalCalendar.updateMany({
      where: { id, userId: who.id },
      data: { name },
    });
    if (count === 0) throw new ApiError(404, "NOT_FOUND", "Calendar not found");
    this.live.me(who.id);
    const row = await this.prisma.externalCalendar.findUniqueOrThrow({ where: { id } });
    return infoOf(row);
  }

  async remove(who: Who, id: string): Promise<void> {
    const { count } = await this.prisma.externalCalendar.deleteMany({
      where: { id, userId: who.id },
    });
    if (count === 0) throw new ApiError(404, "NOT_FOUND", "Calendar not found");
    this.live.me(who.id);
  }

  /** The appointments of today, after reading again what is older than 15 minutes. */
  async today(who: Who, now = new Date()): Promise<ExternalEventsInfo> {
    const old = new Date(now.getTime() - FRESH_MS);
    const due = (await this.rows(who)).filter((row) => row.attemptedAt <= old);
    await Promise.all(due.map((row) => this.refresh(who, row, old, now)));
    const rows = await this.rows(who);
    const day = dateInZone(now, who.timezone);
    const events = rows.flatMap((row) =>
      (row.events as unknown as ReadEvent[]).flatMap((event): ExternalEvent[] => {
        const span = spanOf(event, day, who.timezone);
        return span
          ? [
              {
                calendarId: row.id,
                calendar: row.name,
                title: event.title,
                location: event.location,
                ...span,
              },
            ]
          : [];
      }),
    );
    return {
      day,
      events: events.sort((a, b) => (a.start ?? -1) - (b.start ?? -1)),
      failed: rows.filter((row) => row.problem !== null).map((row) => row.name),
    };
  }

  private rows(who: Who): Promise<ExternalCalendar[]> {
    return this.prisma.externalCalendar.findMany({
      where: { userId: who.id },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
  }

  private async refresh(who: Who, row: ExternalCalendar, old: Date, now: Date): Promise<void> {
    // Whoever sets the time reads it; a second window finds it taken.
    const { count } = await this.prisma.externalCalendar.updateMany({
      where: { id: row.id, attemptedAt: { lte: old } },
      data: { attemptedAt: now },
    });
    if (count === 0) return;
    let data: Prisma.ExternalCalendarUpdateManyMutationInput;
    try {
      const url = this.open(row.urlSealed);
      if (url === null) throw new CalendarFetchError("unreadable");
      const events = await this.read(url, who, now);
      data = {
        events: events as unknown as Prisma.InputJsonValue,
        fetchedAt: now,
        problem: null,
      };
    } catch (error) {
      // The last good appointments stay.
      data = { problem: problemOf(error) };
    }
    // It may have been deleted meanwhile.
    await this.prisma.externalCalendar.updateMany({ where: { id: row.id }, data });
  }

  private async read(url: string, who: Who, now: Date): Promise<ReadEvent[]> {
    const today = dateInZone(now, who.timezone);
    return readCalendar(
      await this.fetcher.fetch(url),
      // A day back as well: the person may be on the way to another zone.
      { from: addDays(today, -1), to: addDays(today, DAYS_AHEAD) },
      who.timezone,
    );
  }

  private open(sealed: string): string | null {
    try {
      return this.box?.open(sealed) ?? null;
    } catch (error) {
      if (error instanceof SecretBoxError) return null;
      throw error;
    }
  }
}

function problemOf(error: unknown): CalendarProblem {
  if (error instanceof CalendarFetchError) return error.problem;
  if (error instanceof CalendarUnreadable) return "notCalendar";
  throw error;
}

/** The part of an appointment that lies on a day, or null when none does. */
function spanOf(
  event: ReadEvent,
  day: string,
  zone: string,
): { start: number | null; minutes: number | null } | null {
  if (event.allDay) {
    return event.start <= day && event.end > day ? { start: null, minutes: null } : null;
  }
  const from = new Date(event.start);
  const to = new Date(event.end);
  const firstDay = dateInZone(from, zone);
  const lastDay = dateInZone(to, zone);
  if (firstDay > day || lastDay < day) return null;
  const minuteOf = (at: Date) => {
    const time = timeInZone(at, zone);
    return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  };
  const start = firstDay < day ? 0 : minuteOf(from);
  const end = lastDay > day ? MINUTES_PER_DAY : minuteOf(to);
  // It ended at midnight: that belongs to the day before.
  if (firstDay < day && end === 0) return null;
  if (start === 0 && end === MINUTES_PER_DAY) return { start: null, minutes: null };
  return { start, minutes: Math.max(0, end - start) };
}
