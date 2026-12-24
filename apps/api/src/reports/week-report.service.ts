import {
  addDays,
  dateInZone,
  dueDay,
  mondayOf,
  planState,
  WEEK_REPORT_TASKS_MAX,
  type WeekReport,
  type WeekReportPart,
  type WeekReportQuery,
  type WeekReportTask,
  zonedTimeToInstant,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { ProjectsService } from "../projects/projects.service.js";
import { taskPlaces } from "./task-places.js";

const SELECT = {
  id: true,
  title: true,
  done: true,
  doneAt: true,
  dueDate: true,
  dueAt: true,
  deadline: true,
  assignees: { select: { user: { select: { name: true } } } },
} as const satisfies Prisma.TaskSelect;
type Row = Prisma.TaskGetPayload<{ select: typeof SELECT }>;

/** Who reads: the clocks of the person decide where a week begins. */
interface Reader {
  readonly id: string;
  readonly timezone: string;
}

/**
 * The weekly report (D12): what was done from Monday to Sunday, what is overdue now, and what
 * comes due in the week after. Only tasks the person can read.
 */
@Injectable()
export class WeekReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
  ) {}

  async report(reader: Reader, query: WeekReportQuery, now = new Date()): Promise<WeekReport> {
    const from = mondayOf(query.week);
    const next = addDays(from, 7);
    const mine: Prisma.TaskWhereInput =
      query.scope === "mine"
        ? {
            OR: [
              { assignees: { some: { userId: reader.id } } },
              { assignees: { none: {} }, project: { ownerId: reader.id } },
            ],
          }
        : {};
    const seen = this.projects.accessibleWhere(reader.id);
    const midnight = (day: string) => zonedTimeToInstant(day, "00:00", reader.timezone);
    const [done, open] = await Promise.all([
      // What was put into the archive since, with its project or alone, was still done.
      this.read(
        reader,
        {
          AND: [
            {
              done: true,
              deletedAt: null,
              doneAt: { gte: midnight(from), lt: midnight(next) },
              OR: [{ project: seen }, { placements: { some: { project: seen } } }],
            },
            mine,
          ],
        },
        false,
      ),
      this.read(
        reader,
        {
          AND: [
            {
              done: false,
              deletedAt: null,
              archivedAt: null,
              ...this.projects.taskActiveWhere(reader.id),
            },
            { OR: [{ dueDate: { not: null } }, { deadline: { not: null } }] },
            mine,
          ],
        },
        true,
      ),
    ]);
    const parts: Record<"done" | "overdue" | "next", WeekReportTask[]> = {
      done: done.map(({ row, task }) => ({
        ...task,
        day: dateInZone(row.doneAt ?? now, reader.timezone),
      })),
      overdue: [],
      next: [],
    };
    for (const { row, task } of open) {
      const plan = datesOf(row);
      // The due date and the hard deadline (A20) both count, whichever comes first.
      const days = [dueDay(plan, reader.timezone), plan.deadline]
        .filter((day) => day !== null)
        .sort();
      // Overdue counts there alone, also when the week that is looked at is long gone.
      const overdue = planState(plan, now, reader.timezone) === "overdue";
      const day = overdue ? days[0] : days.find((day) => day >= next && day < addDays(next, 7));
      if (day) parts[overdue ? "overdue" : "next"].push({ ...task, day });
    }
    return {
      from,
      to: addDays(next, -1),
      done: partOf(parts.done),
      overdue: partOf(parts.overdue),
      next: partOf(parts.next),
    };
  }

  private async read(reader: Reader, where: Prisma.TaskWhereInput, active: boolean) {
    const [rows, places] = await Promise.all([
      this.prisma.task.findMany({ where, select: SELECT }),
      taskPlaces(this.prisma, this.projects, reader.id, where, { active }),
    ]);
    return rows.flatMap((row) => {
      const place = places.get(row.id);
      if (!place) return [];
      const people = row.assignees
        .map((entry) => entry.user.name)
        .sort((a, b) => a.localeCompare(b, "de"));
      return [{ row, task: { id: row.id, ...place, people } }];
    });
  }
}

function partOf(tasks: WeekReportTask[]): WeekReportPart {
  tasks.sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title, "de"));
  return { total: tasks.length, tasks: tasks.slice(0, WEEK_REPORT_TASKS_MAX) };
}

const datesOf = (row: Row) => ({
  done: row.done,
  dueDate: row.dueDate?.toISOString().slice(0, 10) ?? null,
  dueAt: row.dueAt?.toISOString() ?? null,
  deadline: row.deadline?.toISOString().slice(0, 10) ?? null,
});
