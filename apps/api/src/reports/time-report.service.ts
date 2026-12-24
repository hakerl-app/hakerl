import {
  dateInZone,
  DELETED_ACCOUNT_NAMES,
  type Language,
  NO_CUSTOMER,
  type ReportChoice,
  TIME_REPORT_MAX_ENTRIES,
  type TimeExportQuery,
  type TimeReport,
  type TimeReportGroup,
  type TimeReportQuery,
  type TimeReportRow,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { toCsv } from "../export/csv.js";
import type { Prisma } from "../generated/prisma/client.js";
import { taskVisibleWhere } from "../projects/project-access.js";
import { ProjectsService } from "../projects/projects.service.js";
import { type TaskPlace, taskPlaces } from "./task-places.js";

/** All entries of one task, one person and one day. */
interface Sum {
  place: TaskPlace;
  userId: string | null;
  day: string;
  minutes: number;
  entries: number;
}

const day = (date: string) => new Date(`${date}T00:00:00.000Z`);
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/**
 * The time spent, added up (A19): only on tasks the user can read, also on archived ones,
 * never on those in the trash. A task counts under its own project; one that the user sees
 * only through a further project (A17) counts under that one, with the customer there.
 */
@Injectable()
export class TimeReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
  ) {}

  async report(userId: string, query: TimeReportQuery): Promise<TimeReport> {
    const all = await this.sums(userId, query);
    const people = await this.people(all.flatMap((sum) => sum.userId ?? []));
    const kept = all.filter((sum) => matches(sum, query));
    const rows = new Map<
      string | null,
      { name: string | null; minutes: number; entries: number }
    >();
    for (const sum of kept) {
      const { id, name } = groupOf(sum, query.groupBy, people);
      const row = rows.get(id) ?? { name, minutes: 0, entries: 0 };
      row.minutes += sum.minutes;
      row.entries += sum.entries;
      rows.set(id, row);
    }
    const list: TimeReportRow[] = [...rows].map(([id, row]) => ({ id, ...row }));
    list.sort((a, b) =>
      query.groupBy === "month"
        ? (a.id ?? "").localeCompare(b.id ?? "")
        : b.minutes - a.minutes || (a.name ?? "").localeCompare(b.name ?? "", "de"),
    );
    return {
      from: query.from,
      to: query.to,
      groupBy: query.groupBy,
      minutes: kept.reduce((total, sum) => total + sum.minutes, 0),
      entries: kept.reduce((total, sum) => total + sum.entries, 0),
      rows: list,
      choices: {
        customers: choices(all.flatMap((sum) => sum.place.customer ?? [])),
        projects: choices(all.map((sum) => sum.place.project)),
        people: choices([...people].map(([id, name]) => ({ id, name }))),
      },
    };
  }

  /** One line per entry, for a spreadsheet: with the minutes, and the hours. */
  async csv(userId: string, query: TimeExportQuery, language: Language): Promise<string> {
    const where = this.where(userId, query);
    if ((await this.prisma.timeEntry.count({ where })) > TIME_REPORT_MAX_ENTRIES) {
      throw new ApiError(413, "EXPORT_TOO_LARGE", "The period holds too many entries");
    }
    const entries = await this.prisma.timeEntry.findMany({
      where,
      include: { user: { select: { name: true } } },
      orderBy: [{ day: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    });
    const places = await this.places(userId, query);
    const rows = entries.flatMap((entry) => {
      const place = places.get(entry.taskId);
      if (!place || !matches({ place }, query)) return [];
      return [
        [
          isoDay(entry.day),
          entry.user?.name ?? DELETED_ACCOUNT_NAMES[language],
          place.customer?.name ?? "",
          place.project.name,
          place.title,
          String(entry.minutes),
          hoursOf(entry.minutes, language),
          entry.note ?? "",
        ],
      ];
    });
    return toCsv([TIME_HEADERS[language], ...rows]);
  }

  private where(userId: string, query: TimeExportQuery) {
    return {
      day: { gte: day(query.from), lte: day(query.to) },
      ...(query.userId ? { userId: query.userId } : {}),
      task: { deletedAt: null, project: { deletedAt: null }, ...taskVisibleWhere(userId) },
    } satisfies Prisma.TimeEntryWhereInput;
  }

  /** Added up by the database per task, person and day; the filters come afterwards. */
  private async sums(userId: string, query: TimeReportQuery): Promise<Sum[]> {
    const { userId: _person, ...period } = query;
    const groups = await this.prisma.timeEntry.groupBy({
      by: ["taskId", "userId", "day"],
      where: this.where(userId, period),
      _sum: { minutes: true },
      _count: true,
    });
    const places = await this.places(userId, period);
    return groups.flatMap((group) => {
      const place = places.get(group.taskId);
      return place
        ? [
            {
              place,
              userId: group.userId,
              day: isoDay(group.day),
              minutes: group._sum.minutes ?? 0,
              entries: group._count,
            },
          ]
        : [];
    });
  }

  /** What the tasks with time in the period belong to. */
  private places(userId: string, query: TimeExportQuery): Promise<Map<string, TaskPlace>> {
    const { task, ...entry } = this.where(userId, query);
    return taskPlaces(
      this.prisma,
      this.projects,
      userId,
      { ...task, timeEntries: { some: entry } },
      { active: false },
    );
  }

  private async people(ids: readonly string[]): Promise<Map<string, string>> {
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, name: true },
    });
    return new Map(users.map((user) => [user.id, user.name]));
  }
}

/** The filters. The one for the person is optional: the export filters it in the database. */
function matches(
  sum: { place: TaskPlace; userId?: string | null },
  query: TimeExportQuery,
): boolean {
  const { place } = sum;
  if (query.customerId && (place.customer?.id ?? NO_CUSTOMER) !== query.customerId) return false;
  if (query.projectId && place.project.id !== query.projectId) return false;
  return !query.userId || sum.userId === undefined || sum.userId === query.userId;
}

function groupOf(
  sum: Sum,
  group: TimeReportGroup,
  people: ReadonlyMap<string, string>,
): { id: string | null; name: string | null } {
  switch (group) {
    case "customer":
      return sum.place.customer ?? { id: null, name: null };
    case "project":
      return sum.place.project;
    case "person":
      return { id: sum.userId, name: sum.userId ? (people.get(sum.userId) ?? null) : null };
    case "month":
      return { id: sum.day.slice(0, 7), name: null };
  }
}

function choices(found: readonly ReportChoice[]): ReportChoice[] {
  return [...new Map(found.map(({ id, name }) => [id, { id, name }])).values()].sort((a, b) =>
    a.name.localeCompare(b.name, "de"),
  );
}

/** The columns of the table (J8). */
const TIME_HEADERS: Readonly<Record<Language, readonly string[]>> = {
  de: ["Tag", "Person", "Kunde", "Projekt", "Aufgabe", "Minuten", "Stunden", "Notiz"],
  en: ["Day", "Person", "Customer", "Project", "Task", "Minutes", "Hours", "Note"],
};

/** Minutes as hours, the way a spreadsheet of this language reads them: "1,50" or "1.50". */
function hoursOf(minutes: number, language: Language): string {
  const hours = (minutes / 60).toFixed(2);
  return language === "de" ? hours.replace(".", ",") : hours;
}

/** The name of the file of an export. */
export function timeFileName(
  query: TimeExportQuery,
  now: Date,
  timezone: string,
  language: Language,
): string {
  const [name, until] = language === "de" ? ["zeit", "bis"] : ["time", "to"];
  return `hakerl-${name}-${query.from}-${until}-${query.to}-${dateInZone(now, timezone)}.csv`;
}
