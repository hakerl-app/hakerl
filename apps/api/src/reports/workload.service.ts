import {
  dateInZone,
  minutesLeft,
  NOBODY,
  REPORT_TASKS_MAX,
  type UserSummary,
  type ViewTask,
  type Workload,
  workloadCell,
  type WorkloadTasksQuery,
  workloadWeeks,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { ProjectsService } from "../projects/projects.service.js";
import type { Actor } from "../tasks/tasks.service.js";
import { ViewsService } from "../views/views.service.js";

interface Cell {
  tasks: number;
  minutes: number;
  withoutEstimate: number;
}
const empty = (): Cell => ({ tasks: 0, minutes: 0, withoutEstimate: 0 });

const PERSON = { select: { id: true, name: true, initials: true } } as const;

/**
 * The workload (C18): the open tasks the user can read, per person and week. A task with
 * several people counts for each of them in full.
 */
@Injectable()
export class WorkloadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly views: ViewsService,
  ) {}

  async table(actor: Actor, now = new Date()): Promise<Workload> {
    const today = dateInZone(now, actor.timezone);
    const [people, tasks] = await Promise.all([
      this.prisma.user.findMany({ where: { disabledAt: null }, ...PERSON }),
      this.tasks(actor, {}),
    ]);
    const rows = new Map<
      string | null,
      { user: UserSummary | null; cells: Record<string, Cell>; total: Cell }
    >(people.map((user) => [user.id, { user, cells: {}, total: empty() }]));
    for (const task of tasks) {
      const key = workloadCell(dues(task), now, actor.timezone, today);
      const left = minutesLeft(task);
      const assigned: (UserSummary | null)[] = task.assignees.map((entry) => entry.user);
      for (const user of assigned.length > 0 ? assigned : [null]) {
        // A blocked account that still has work stands in the table as well.
        const row = rows.get(user?.id ?? null) ?? { user, cells: {}, total: empty() };
        rows.set(user?.id ?? null, row);
        for (const cell of [(row.cells[key] ??= empty()), row.total]) {
          cell.tasks += 1;
          if (left === null) cell.withoutEstimate += 1;
          else cell.minutes += left;
        }
      }
    }
    return {
      weeks: workloadWeeks(today),
      rows: [...rows.values()].sort((a, b) =>
        a.user && b.user ? a.user.name.localeCompare(b.user.name, "de") : a.user ? -1 : 1,
      ),
    };
  }

  /** The tasks behind one cell, earliest due date first. */
  async cell(actor: Actor, query: WorkloadTasksQuery, now = new Date()): Promise<ViewTask[]> {
    const today = dateInZone(now, actor.timezone);
    const tasks = await this.tasks(actor, {
      assignees: query.userId === NOBODY ? { none: {} } : { some: { userId: query.userId } },
    });
    const ids = tasks
      .filter((task) => workloadCell(dues(task), now, actor.timezone, today) === query.cell)
      .map((task) => task.id);
    return this.views.inOrder(actor, ids, REPORT_TASKS_MAX);
  }

  private tasks(actor: Actor, only: Prisma.TaskWhereInput) {
    return this.prisma.task.findMany({
      where: {
        ...only,
        done: false,
        deletedAt: null,
        archivedAt: null,
        ...this.projects.taskActiveWhere(actor.id),
      },
      select: {
        id: true,
        dueDate: true,
        dueAt: true,
        deadline: true,
        estimateMinutes: true,
        loggedMinutes: true,
        assignees: { select: { user: PERSON } },
      },
    });
  }
}

const dues = (task: { dueDate: Date | null; dueAt: Date | null; deadline: Date | null }) => ({
  done: false,
  dueDate: task.dueDate?.toISOString().slice(0, 10) ?? null,
  dueAt: task.dueAt?.toISOString() ?? null,
  deadline: task.deadline?.toISOString().slice(0, 10) ?? null,
});
