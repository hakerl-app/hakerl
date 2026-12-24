import {
  addDays,
  dateInZone,
  MATRIX_LIMIT,
  type PlanFields,
  planState,
  planToday,
  type TaskSummary,
  type SidebarCounts,
  type ViewId,
  type ViewTask,
  VIEW_IDS,
  strongestRole,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { ProjectsService } from "../projects/projects.service.js";
import { type Actor, forSummary, toSummary } from "../tasks/tasks.service.js";

/** Most tasks one view returns. */
const LIMIT = 500;
/** Earliest due date first; tasks without one last, in the order they were created. */
const VIEW_ORDER = [
  { dueDate: { sort: "asc", nulls: "last" } },
  { dueAt: { sort: "asc", nulls: "first" } },
  { createdAt: "asc" },
  { id: "asc" },
] satisfies Prisma.TaskOrderByWithRelationInput[];
const day = (date: string) => new Date(`${date}T00:00:00.000Z`);

/**
 * The fixed views (B2, spec 4.3): Heute, Geplant, Wichtig, Mir zugewiesen, Überfällig.
 * Each is a query over the open tasks of all projects the user can see; everything is built on
 * ProjectsService.accessibleWhere, so a view never shows a task from a project without access
 * (spec 4.1). Tasks that are done, archived or in the trash are left out.
 *
 * "Today" and "overdue" follow the user's own calendar: a task due at 23:30 in Vienna is
 * already tomorrow's task for somebody in Tokyo.
 */
@Injectable()
export class ViewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
  ) {}

  async list(actor: Actor, view: ViewId, now = new Date()): Promise<ViewTask[]> {
    return this.withProjects(actor, await this.query(actor, view, now));
  }

  /** The first tasks of a view that also meet `only`; the others are not loaded. */
  async first(
    actor: Actor,
    view: ViewId,
    now: Date,
    max: number,
    only: Prisma.TaskWhereInput = {},
  ): Promise<ViewTask[]> {
    const where = { AND: [this.whereOf(actor, view, now), only] };
    const ids = (await this.dues(where, this.exactly(actor, view, now)))
      .slice(0, max)
      .map((row) => row.id);
    if (ids.length === 0) return [];
    const rows = await this.prisma.task.findMany({
      where: { id: { in: ids } },
      include: forSummary,
      orderBy: VIEW_ORDER,
    });
    return this.withProjects(actor, rows.map(toSummary));
  }

  /** The first of these tasks in the order of the views (C17, C18): earliest due date first. */
  async inOrder(actor: Actor, ids: readonly string[], max: number): Promise<ViewTask[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.task.findMany({
      where: { id: { in: [...ids] } },
      include: forSummary,
      orderBy: VIEW_ORDER,
      take: max,
    });
    return this.withProjects(actor, rows.map(toSummary));
  }

  /**
   * Adds to each task the project it comes from and the user's role there. A task from a
   * project the user cannot see is dropped.
   */
  async withProjects(actor: Actor, shown: readonly TaskSummary[]): Promise<ViewTask[]> {
    // As the user sees them (A17): an archived own project puts a task aside here, so only an
    // active one counts; else the task stands in the first further project they see.
    const [tasks, projects] = await Promise.all([
      this.projects.seenBy(actor.id, shown, { activeHomes: true }),
      // The inbox counts here: its tasks show up in the views like those of any project.
      this.projects.list(actor.id, { inbox: true }),
    ]);
    const byId = new Map(projects.map((project) => [project.id, project]));
    return tasks.flatMap((task) => {
      const project = byId.get(task.projectId);
      if (!project) return [];
      // The strongest role of all the projects the user sees it in.
      const roles = [task.projectId, ...(task.alsoIn ?? []).map((entry) => entry.id)].flatMap(
        (id) => {
          const role = byId.get(id)?.role;
          return role ? [role] : [];
        },
      );
      return [
        {
          ...task,
          projectName: project.name,
          projectColor: project.color ?? null,
          role: strongestRole(roles) ?? project.role,
        },
      ];
    });
  }

  /**
   * The counters of the sidebar: every view, the open tasks in the user's own inbox and the
   * open tasks on today's "Mein Tag".
   */
  async counts(actor: Actor, now = new Date()): Promise<SidebarCounts> {
    const open = { done: false, deletedAt: null, archivedAt: null };
    const [sizes, inbox, myDay] = await Promise.all([
      Promise.all(
        VIEW_IDS.map(async (view) => [view, await this.count(actor, view, now)] as const),
      ),
      this.prisma.task.count({
        where: { ...open, project: { ownerId: actor.id, kind: "INBOX", deletedAt: null } },
      }),
      this.prisma.myDayEntry.count({
        where: {
          userId: actor.id,
          day: day(dateInZone(now, actor.timezone)),
          task: { ...open, ...this.projects.taskActiveWhere(actor.id) },
        },
      }),
    ]);
    return { ...(Object.fromEntries(sizes) as Record<ViewId, number>), inbox, myDay };
  }

  /**
   * The tasks of the Eisenhower matrix (B10, spec 4.18): the open tasks in active
   * projects the user sees, that are assigned to them or lie without anybody responsible in a
   * project they own (the inbox, their lists and projects). Not a view of VIEW_IDS: it has no
   * number in the sidebar.
   */
  async matrix(actor: Actor): Promise<ViewTask[]> {
    const rows = await this.prisma.task.findMany({
      // AND: the filter of the active projects stays, whatever the second part says.
      where: {
        AND: [
          {
            done: false,
            deletedAt: null,
            archivedAt: null,
            ...this.projects.taskActiveWhere(actor.id),
          },
          {
            OR: [
              { assignees: { some: { userId: actor.id } } },
              { assignees: { none: {} }, project: { ownerId: actor.id } },
            ],
          },
        ],
      },
      include: forSummary,
      orderBy: VIEW_ORDER,
      take: MATRIX_LIMIT,
    });
    return this.withProjects(actor, rows.map(toSummary));
  }

  /** What the database looks for: the view itself, or a little more (see `exactly`). */
  private whereOf(actor: Actor, view: ViewId, now: Date): Prisma.TaskWhereInput {
    const today = dateInZone(now, actor.timezone);
    const open: Prisma.TaskWhereInput = {
      done: false,
      deletedAt: null,
      archivedAt: null,
      // Tasks of archived projects are put aside with their project (C5); a task also stands
      // in its further projects (A17).
      ...this.projects.taskActiveWhere(actor.id),
    };
    // A due time belongs to a day that depends on the time zone, so the database narrows the
    // search by a day of slack and the exact rule is applied afterwards.
    const where: Record<ViewId, Prisma.TaskWhereInput> = {
      today: {
        OR: [
          { dueDate: { gte: day(addDays(today, -1)), lte: day(addDays(today, 1)) } },
          { deadline: day(today) },
        ],
      },
      planned: { OR: [{ dueDate: { not: null } }, { deadline: { not: null } }] },
      important: { starred: true },
      assigned: { assignees: { some: { userId: actor.id } } },
      overdue: {
        OR: [{ dueDate: { lte: day(addDays(today, 1)) } }, { deadline: { lt: day(today) } }],
      },
    };
    return { AND: [open, where[view]] };
  }

  /** The exact rule of the views that go by the clock of the user; null for the others. */
  private exactly(actor: Actor, view: ViewId, now: Date): ((task: PlanFields) => boolean) | null {
    const zone = actor.timezone;
    if (view === "today") return (task) => planToday(task, now, zone);
    if (view === "overdue") return (task) => planState(task, now, zone) === "overdue";
    return null;
  }

  /** The tasks of a view in display order. */
  private async query(actor: Actor, view: ViewId, now: Date): Promise<TaskSummary[]> {
    const rows = await this.prisma.task.findMany({
      where: this.whereOf(actor, view, now),
      include: forSummary,
      orderBy: VIEW_ORDER,
      take: LIMIT,
    });
    const tasks = rows.map(toSummary);
    const rule = this.exactly(actor, view, now);
    return rule === null ? tasks : tasks.filter(rule);
  }

  /** How many tasks `query` returns, without loading them: the sidebar asks often. */
  private async count(actor: Actor, view: ViewId, now: Date): Promise<number> {
    const where = this.whereOf(actor, view, now);
    const rule = this.exactly(actor, view, now);
    if (rule === null) return Math.min(await this.prisma.task.count({ where }), LIMIT);
    return (await this.dues(where, rule)).length;
  }

  /** The ids of the tasks of a view in display order, by their due date alone. */
  private async dues(
    where: Prisma.TaskWhereInput,
    rule: ((task: PlanFields) => boolean) | null,
  ): Promise<{ id: string }[]> {
    const rows = await this.prisma.task.findMany({
      where,
      select: { id: true, done: true, dueDate: true, dueAt: true, deadline: true },
      orderBy: VIEW_ORDER,
      take: LIMIT,
    });
    if (rule === null) return rows;
    return rows.filter((row) =>
      rule({
        done: row.done,
        dueDate: row.dueDate?.toISOString().slice(0, 10) ?? null,
        dueAt: row.dueAt?.toISOString() ?? null,
        deadline: row.deadline?.toISOString().slice(0, 10) ?? null,
      }),
    );
  }
}
