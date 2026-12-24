import {
  addDays,
  createSavedFilterRequestSchema,
  dateInZone,
  type Grouping,
  GROUPINGS,
  isFieldGrouping,
  matches,
  NO_FILTER,
  NONE,
  PROJECT_VIEWS,
  type ProjectView,
  type SavedFilterInfo,
  SAVED_FILTERS_PER_USER,
  type TaskFilter,
  taskFilterSchema,
  updateSavedFilterRequestSchema,
  type ViewTask,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";
import type { z } from "zod";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { type Actor, forSummary, toSummary } from "../tasks/tasks.service.js";
import { ViewsService } from "../views/views.service.js";

export type CreateSavedFilter = z.output<typeof createSavedFilterRequestSchema>;
export type UpdateSavedFilter = z.output<typeof updateSavedFilterRequestSchema>;

/** Most tasks a filter returns, like a fixed view. */
const LIMIT = 500;
const inOrder = [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }] as const;
const day = (date: string) => new Date(`${date}T00:00:00.000Z`);

interface SavedFilterRow {
  readonly id: string;
  readonly name: string;
  readonly projectId: string | null;
  readonly filter: Prisma.JsonValue;
  readonly grouping: string;
  readonly view: string | null;
  readonly pinned: boolean;
}

const oneOf = <T extends string>(values: readonly T[], value: string | null): T | null =>
  values.find((entry) => entry === value) ?? null;

/** The stored filter; one the schema does not know (written by hand) lets everything pass. */
function readFilter(value: Prisma.JsonValue): TaskFilter {
  const parsed = taskFilterSchema.safeParse(value);
  return parsed.success ? parsed.data : NO_FILTER;
}

/** The stored grouping; by a field only in a filter of a project (A15). */
function readGrouping(value: string, projectId: string | null): Grouping {
  if (isFieldGrouping(value)) return projectId === null ? "column" : value;
  return oneOf(GROUPINGS, value) ?? "column";
}

/**
 * The filter as it is stored. Own fields belong to one project (A15): a filter for all
 * projects keeps no conditions on them.
 */
function storedFilter(filter: TaskFilter, projectId: string | null): Prisma.InputJsonObject {
  const { fields, ...rest } = filter;
  return projectId === null || fields === undefined || Object.keys(fields).length === 0
    ? { ...rest }
    : { ...rest, fields: { ...fields } };
}

/**
 * Saved filters (B7): a user keeps the filter of a project under a name, for that project or
 * for all projects they can see, and pins it to the sidebar (G6).
 *
 * Every query is bound to the user's own id: somebody else's filter does not exist for them
 * (404). A filter only ever shows tasks of projects the user can see right now (spec
 * 4.1): a filter of a project the user lost access to stays, but finds nothing, and its
 * project has no name for them.
 */
@Injectable()
export class SavedFiltersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly views: ViewsService,
    private readonly live: LiveEventsService,
  ) {}

  /** The user's filters in the order set by hand. */
  async list(userId: string): Promise<SavedFilterInfo[]> {
    const rows = await this.prisma.savedFilter.findMany({
      where: { userId },
      orderBy: [...inOrder],
      select: {
        id: true,
        name: true,
        projectId: true,
        filter: true,
        grouping: true,
        view: true,
        pinned: true,
      },
    });
    const projectIds = [...new Set(rows.flatMap((row) => (row.projectId ? [row.projectId] : [])))];
    const visible =
      projectIds.length === 0
        ? []
        : await this.prisma.project.findMany({
            where: { id: { in: projectIds }, ...this.projects.activeWhere(userId) },
            select: { id: true, name: true },
          });
    const names = new Map(visible.map((project) => [project.id, project.name]));
    return rows.map((row) => this.toInfo(row, names));
  }

  private toInfo(row: SavedFilterRow, names: ReadonlyMap<string, string>): SavedFilterInfo {
    return {
      id: row.id,
      name: row.name,
      projectId: row.projectId,
      projectName: row.projectId ? (names.get(row.projectId) ?? null) : null,
      filter: readFilter(row.filter),
      grouping: readGrouping(row.grouping, row.projectId),
      view: row.projectId ? oneOf<ProjectView>(PROJECT_VIEWS, row.view) : null,
      pinned: row.pinned,
    };
  }

  /** Saves a filter at the end of the user's list. */
  async create(userId: string, input: CreateSavedFilter): Promise<SavedFilterInfo[]> {
    if (input.projectId !== null) {
      const project = await this.prisma.project.findFirst({
        where: { id: input.projectId, ...this.projects.activeWhere(userId) },
        select: { id: true },
      });
      // No access looks exactly like "does not exist".
      if (!project) throw new ApiError(404, "NOT_FOUND", "Project not found");
    }
    await this.changing(userId, async (tx) => {
      const filters = await tx.savedFilter.findMany({
        where: { userId },
        select: { name: true, position: true },
      });
      if (filters.length >= SAVED_FILTERS_PER_USER) {
        throw new ApiError(
          400,
          "TOO_MANY_FILTERS",
          `At most ${String(SAVED_FILTERS_PER_USER)} saved filters`,
        );
      }
      this.requireFreeName(filters, input.name);
      const last = Math.max(-1, ...filters.map((filter) => filter.position));
      await tx.savedFilter.create({
        data: {
          userId,
          name: input.name,
          projectId: input.projectId,
          filter: storedFilter(input.filter, input.projectId),
          grouping: readGrouping(input.grouping, input.projectId),
          // Without a project there is no look to open it in.
          view: input.projectId === null ? null : input.view,
          pinned: input.pinned,
          position: last + 1,
        },
      });
    });
    return this.list(userId);
  }

  /** Renames a filter, changes what it filters, pins it or moves it to another place. */
  async update(
    userId: string,
    filterId: string,
    changes: UpdateSavedFilter,
  ): Promise<SavedFilterInfo[]> {
    await this.changing(userId, async (tx) => {
      const filters = await tx.savedFilter.findMany({
        where: { userId },
        orderBy: [...inOrder],
        select: { id: true, name: true, position: true, projectId: true },
      });
      const filter = filters.find((entry) => entry.id === filterId);
      if (!filter) throw new ApiError(404, "NOT_FOUND", "Saved filter not found");
      if (changes.name !== undefined) {
        this.requireFreeName(
          filters.filter((entry) => entry.id !== filterId),
          changes.name,
        );
      }
      await tx.savedFilter.update({
        where: { id: filterId },
        data: {
          ...(changes.name === undefined ? {} : { name: changes.name }),
          ...(changes.filter === undefined
            ? {}
            : { filter: storedFilter(changes.filter, filter.projectId) }),
          ...(changes.grouping === undefined
            ? {}
            : { grouping: readGrouping(changes.grouping, filter.projectId) }),
          ...(changes.view === undefined || filter.projectId === null
            ? {}
            : { view: changes.view }),
          ...(changes.pinned === undefined ? {} : { pinned: changes.pinned }),
        },
      });
      if (changes.position === undefined) return;
      const others = filters.filter((entry) => entry.id !== filterId);
      const next = [
        ...others.slice(0, changes.position),
        filter,
        ...others.slice(changes.position),
      ];
      for (const [position, entry] of next.entries()) {
        if (entry.position === position) continue;
        await tx.savedFilter.update({ where: { id: entry.id }, data: { position } });
      }
    });
    return this.list(userId);
  }

  /** Deletes a filter. The tasks it found stay as they are. */
  async remove(userId: string, filterId: string): Promise<SavedFilterInfo[]> {
    const { count } = await this.prisma.savedFilter.deleteMany({
      where: { id: filterId, userId },
    });
    if (count === 0) throw new ApiError(404, "NOT_FOUND", "Saved filter not found");
    this.live.me(userId);
    return this.list(userId);
  }

  /**
   * The open tasks the filter finds: in its project, or in all projects the user can see, like
   * the fixed views. Earliest due date first, at most LIMIT.
   */
  async tasks(actor: Actor, filterId: string, now = new Date()): Promise<ViewTask[]> {
    const saved = await this.prisma.savedFilter.findFirst({
      where: { id: filterId, userId: actor.id },
      select: { projectId: true, filter: true },
    });
    if (!saved) throw new ApiError(404, "NOT_FOUND", "Saved filter not found");
    const filter = readFilter(saved.filter);
    const rows = await this.prisma.task.findMany({
      where: {
        AND: [
          {
            done: false,
            deletedAt: null,
            archivedAt: null,
            // Tasks of archived projects are put aside with their project (C5); a task also
            // stands in its further projects (A17).
            ...this.projects.taskActiveWhere(actor.id),
          },
          ...(saved.projectId === null
            ? []
            : [
                {
                  OR: [
                    { projectId: saved.projectId },
                    { placements: { some: { projectId: saved.projectId } } },
                  ],
                },
              ]),
          ...this.conditions(filter, dateInZone(now, actor.timezone), actor.id),
        ],
      },
      include: forSummary,
      orderBy: [
        { dueDate: { sort: "asc", nulls: "last" } },
        { dueAt: { sort: "asc", nulls: "first" } },
        { createdAt: "asc" },
        { id: "asc" },
      ],
      take: LIMIT,
    });
    // The exact rule runs on the tasks as the user sees them: one seen through a further
    // project has the customer of that project, never that of its own (A17).
    const shown = await this.views.withProjects(actor, rows.map(toSummary));
    return shown.filter((task) => matches(task, filter, now, actor.timezone));
  }

  /**
   * The filter as a database query. A due time belongs to a day that depends on the time
   * zone, so the due date is narrowed with a day of slack; `matches` applies the exact rule.
   */
  private conditions(filter: TaskFilter, today: string, userId: string): Prisma.TaskWhereInput[] {
    const where: Prisma.TaskWhereInput[] = [];
    if (filter.person !== null) {
      where.push(
        filter.person === NONE
          ? { assignees: { none: {} } }
          : { assignees: { some: { userId: filter.person } } },
      );
    }
    if (filter.label !== null) {
      where.push(
        filter.label === NONE
          ? { labels: { none: {} } }
          : { labels: { some: { labelId: filter.label } } },
      );
    }
    if (filter.priority !== null) where.push({ priority: filter.priority });
    if (filter.customer !== null) {
      // The task's own customer wins; without one the customer of the project applies (C16).
      // Only of a project the user sees: a task seen through a further project has that one's
      // customer, which `matches` checks on the tasks as shown (A17).
      const seen = this.projects.activeWhere(userId);
      const inherited = filter.customer === NONE ? null : filter.customer;
      where.push({
        OR: [
          ...(inherited === null ? [] : [{ customerId: inherited }]),
          { customerId: null, project: { ...seen, customerId: inherited } },
          // Seen through a further project: one with this customer must be among them; which
          // one is first, `matches` settles on the task as shown.
          {
            customerId: null,
            project: { NOT: seen },
            placements: { some: { project: { ...seen, customerId: inherited } } },
          },
        ],
      });
    }
    const from = day(addDays(today, -1));
    switch (filter.due) {
      case null:
        break;
      case NONE:
        where.push({ dueDate: null, deadline: null });
        break;
      case "overdue":
        // The hard deadline (A20) counts too, by the same exact rule in `matches`.
        where.push({
          OR: [{ dueDate: { lte: day(addDays(today, 1)) } }, { deadline: { lt: day(today) } }],
        });
        break;
      case "today":
        where.push({
          OR: [{ dueDate: { gte: from, lte: day(addDays(today, 1)) } }, { deadline: day(today) }],
        });
        break;
      case "week":
        where.push({
          OR: [
            { dueDate: { gte: from, lte: day(addDays(today, 7)) } },
            { deadline: { gte: day(today), lte: day(addDays(today, 7)) } },
          ],
        });
        break;
    }
    // Own fields (A15): a value, none, or one of the values of a choice.
    for (const [fieldId, condition] of Object.entries(filter.fields ?? {})) {
      if (condition === "set") {
        where.push({ fieldValues: { some: { fieldId } } });
      } else if (condition === NONE) {
        where.push({ fieldValues: { none: { fieldId } } });
      } else {
        const ids = condition.filter((value) => value !== NONE);
        where.push({
          OR: [
            ...(ids.length > 0
              ? [{ fieldValues: { some: { fieldId, optionId: { in: ids } } } }]
              : []),
            ...(condition.includes(NONE) ? [{ fieldValues: { none: { fieldId } } }] : []),
          ],
        });
      }
    }
    return where;
  }

  /**
   * Runs a change to the user's filters. Changes of one user wait for each other, so that the
   * limit, the unique names and the order hold also when two requests come at the same moment.
   * The database guards the names as well. Once the change has committed, the user's other
   * tabs and devices hear of it.
   */
  private async changing(
    userId: string,
    change: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
        await change(tx);
      });
      this.live.me(userId);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ApiError(409, "NAME_TAKEN", "A saved filter with this name exists already");
      }
      throw error;
    }
  }

  /** Two filters of one user never share a name, whatever the letter case. */
  private requireFreeName(filters: readonly { name: string }[], name: string): void {
    const wanted = name.toLocaleLowerCase("de");
    if (filters.some((filter) => filter.name.toLocaleLowerCase("de") === wanted)) {
      throw new ApiError(409, "NAME_TAKEN", "A saved filter with this name exists already");
    }
  }
}
