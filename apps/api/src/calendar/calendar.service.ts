import {
  addDays,
  CALENDAR_FEED_DAYS_AHEAD,
  CALENDAR_FEED_DAYS_BACK,
  CALENDAR_FEED_FETCHES_PER_MINUTE,
  CALENDAR_FEED_MAX_EVENTS,
  CALENDAR_SECRET_PATTERN,
  type CalendarFeedInfo,
  type CalendarFeedScope,
  dateInZone,
  languageOf,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { recordAudit } from "../audit/audit-entry.js";
import { hashSessionToken, newSessionToken } from "../auth/session-cookie.js";
import { TwoFactorService } from "../auth/two-factor.service.js";
import { ApiError } from "../common/api-error.js";
import type { ClientInfo } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import type { CalendarFeed } from "../generated/prisma/client.js";
import { ProjectsService } from "../projects/projects.service.js";
import { icsCalendar } from "./ics.js";
import { taskEvent } from "./task-event.js";

/** lastFetchedAt is written at most this often: a calendar app fetches every few minutes. */
const NOTE_INTERVAL_MS = 5 * 60 * 1000;
const day = (date: string) => new Date(`${date}T00:00:00.000Z`);

function toInfo(feed: CalendarFeed): CalendarFeedInfo {
  return {
    scope: feed.scope,
    createdAt: feed.createdAt.toISOString(),
    lastFetchedAt: feed.lastFetchedAt?.toISOString() ?? null,
  };
}

/**
 * The calendar subscription (F4, spec 4.14): one secret address per user. The server
 * keeps only the hash of its secret part; a new address replaces the old one. The feed shows
 * the user's open tasks with a due date in the projects the user sees right now, as events.
 */
@Injectable()
export class CalendarService {
  /** Fetches per feed in the running minute: [start of the minute, count]. */
  private readonly fetches = new Map<string, [number, number]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  async state(userId: string): Promise<CalendarFeedInfo | null> {
    const feed = await this.prisma.calendarFeed.findUnique({ where: { userId } });
    return feed ? toInfo(feed) : null;
  }

  /**
   * A new secret address; an earlier one stops working at once.
   *
   * @returns the secret part of the address, this one time, and the subscription
   */
  async create(
    userId: string,
    sessionId: string,
    scope: CalendarFeedScope,
    client: ClientInfo,
  ): Promise<{ secret: string; feed: CalendarFeedInfo }> {
    const secret = newSessionToken();
    const feed = await this.prisma.$transaction(async (tx) => {
      // A block or a new password ends the subscription in one transaction that changes this
      // row and deletes the sessions: under the lock, an address is only made while the
      // session that asks still exists.
      await tx.$queryRaw`SELECT 1 FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      if ((await tx.session.count({ where: { id: sessionId, userId } })) === 0) {
        throw new ApiError(401, "UNAUTHENTICATED", "Sign-in required");
      }
      const { count } = await tx.calendarFeed.deleteMany({ where: { userId } });
      const made = await tx.calendarFeed.create({
        data: { userId, scope, secretHash: hashSessionToken(secret) },
      });
      await recordAudit(tx, {
        kind: "CALENDAR_FEED_CREATED",
        actorId: userId,
        targetUserId: userId,
        client,
        details: { scope, renewed: count > 0 },
      });
      return made;
    });
    return { secret, feed: toInfo(feed) };
  }

  /** Changes what the feed shows; the address stays. */
  async setScope(userId: string, scope: CalendarFeedScope): Promise<CalendarFeedInfo> {
    const { count } = await this.prisma.calendarFeed.updateMany({
      where: { userId },
      data: { scope },
    });
    if (count === 0) throw new ApiError(404, "NOT_FOUND", "No calendar subscription");
    return toInfo(await this.prisma.calendarFeed.findUniqueOrThrow({ where: { userId } }));
  }

  async remove(userId: string, client: ClientInfo): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.calendarFeed.deleteMany({ where: { userId } });
      if (count === 0) throw new ApiError(404, "NOT_FOUND", "No calendar subscription");
      await recordAudit(tx, {
        kind: "CALENDAR_FEED_DELETED",
        actorId: userId,
        targetUserId: userId,
        client,
      });
    });
  }

  /**
   * The feed behind a secret address as an iCalendar file, or null: for an unknown address,
   * a blocked account, and an account that must change its password or set up a second
   * factor first. Throws 429 beyond 60 fetches of one feed a minute.
   *
   * @param appUrl the address of the app, for the link of each event; null leaves it out
   */
  async feed(secret: string, appUrl: string | null, now = new Date()): Promise<string | null> {
    if (!CALENDAR_SECRET_PATTERN.test(secret)) return null;
    const feed = await this.prisma.calendarFeed.findUnique({
      where: { secretHash: hashSessionToken(secret) },
      include: { user: true },
    });
    if (!feed) return null;
    const { user } = feed;
    if (user.disabledAt || user.mustChangePassword || (await this.twoFactor.setupRequired(user))) {
      return null;
    }
    if (!this.allow(feed.id, now.getTime())) {
      throw new ApiError(429, "API_RATE_LIMITED", "Too many fetches of this calendar");
    }
    if (!feed.lastFetchedAt || now.getTime() - feed.lastFetchedAt.getTime() > NOTE_INTERVAL_MS) {
      await this.prisma.calendarFeed.updateMany({
        where: { id: feed.id },
        data: { lastFetchedAt: now },
      });
    }
    const today = dateInZone(now, user.timezone);
    const within = {
      gte: day(addDays(today, -CALENDAR_FEED_DAYS_BACK)),
      lte: day(addDays(today, CALENDAR_FEED_DAYS_AHEAD)),
    };
    const tasks = await this.prisma.task.findMany({
      where: {
        done: false,
        deletedAt: null,
        archivedAt: null,
        // Only projects the user sees right now, and not archived ones (spec 4.1); a
        // task also stands in its further projects (A17).
        ...this.projects.taskActiveWhere(user.id),
        // Without a due date the hard deadline is the day in the calendar (A20). An OR: the
        // filter above has an AND of its own.
        OR: [{ dueDate: within }, { dueDate: null, deadline: within }],
        ...(feed.scope === "ASSIGNED" ? { assignees: { some: { userId: user.id } } } : {}),
      },
      select: {
        id: true,
        title: true,
        milestone: true,
        dueDate: true,
        dueAt: true,
        startDate: true,
        deadline: true,
        updatedAt: true,
      },
      orderBy: [{ dueDate: "asc" }, { dueAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
      take: CALENDAR_FEED_MAX_EVENTS,
    });
    const language = languageOf(user.language);
    return icsCalendar({
      name: "Hakerl",
      product: `-//Hakerl//Hakerl//${language.toUpperCase()}`,
      events: tasks.flatMap((task) => {
        const event = taskEvent(task, appUrl, language);
        return event ? [event] : [];
      }),
    });
  }

  /** Counts a fetch of a feed; false once the minute's share is used up. */
  allow(feedId: string, now = Date.now()): boolean {
    const minute = now - (now % 60_000);
    const [start, count] = this.fetches.get(feedId) ?? [minute, 0];
    const next: [number, number] = start === minute ? [start, count + 1] : [minute, 1];
    this.fetches.set(feedId, next);
    if (this.fetches.size > 10_000) {
      for (const [id, [at]] of this.fetches) if (at !== minute) this.fetches.delete(id);
    }
    return next[1] <= CALENDAR_FEED_FETCHES_PER_MINUTE;
  }
}
