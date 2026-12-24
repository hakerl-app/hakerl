import {
  type BulkChange,
  type BulkResult,
  type BulkTaskState,
  dueDay,
  timeInZone,
  type UpdateTaskRequest,
} from "@hakerl/shared";
import { randomUUID } from "node:crypto";

import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { lockBoards } from "../projects/board-lock.js";
import { ProjectsService } from "../projects/projects.service.js";
import { type Actor, BoardChanged, TasksService } from "./tasks.service.js";

type Effect = () => Promise<void>;

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((entry) => b.includes(entry));

/**
 * Postgres gave up on a transaction: a deadlock (40P01) or a conflict of serialization
 * (40001). Prisma calls that P2034 for its own queries and P2010 for raw ones, such as the
 * locks of the boards.
 */
export function gaveUp(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code === "P2034") return true;
  return (
    error.code === "P2010" &&
    /\b40(P01|001)\b/.test(`${error.message} ${JSON.stringify(error.meta ?? {})}`)
  );
}

/**
 * Changing many tasks at once (G4). Every task goes through the same rules as a change of one
 * task (TasksService.applyUpdate), but all of them in one transaction: either every task is
 * changed, or none. Boards and bells hear of it once the transaction has committed.
 *
 * Every task needs "Bearbeiten". A task the user cannot see makes the whole request "not
 * found", one they only read "forbidden"; nothing is changed then.
 */
@Injectable()
export class BulkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
  ) {}

  /** One change for these tasks. The answer holds them as they were before. */
  async change(actor: Actor, taskIds: readonly string[], change: BulkChange): Promise<BulkResult> {
    const ids = [...new Set(taskIds)];
    for (const id of ids) {
      // Moving belongs to the task's own project (A17), whichever project is named, its own
      // one too: the answer must not tell which one that is.
      if (change.kind === "move") await this.tasks.requireHomeAccess(actor.id, id);
      else await this.tasks.requireAccess(actor.id, id, "EDIT");
    }
    const before = await this.states(actor, ids);
    // As the actor reads them, before the change moves any card (A17).
    const answer = await this.forReader(actor, before);
    const batchId = randomUUID();
    // Every board of every task, further projects too (A17), locked at once in the fixed
    // order: a check-off moves the cards on all of them.
    const placed = await this.prisma.taskPlacement.findMany({
      where: { taskId: { in: before.map((state) => state.id) } },
      select: { projectId: true },
    });
    const boards = [
      ...before.map((state) => state.projectId),
      ...placed.map((entry) => entry.projectId),
      ...(change.kind === "move" ? [change.projectId] : []),
    ];
    await this.retrying(async (tx, effects) => {
      // All boards first, then the tasks in a fixed order: two requests over the same tasks
      // wait for each other instead of each holding what the other needs.
      await lockBoards(tx, boards);
      for (const state of before) {
        if (change.kind === "trash") {
          effects.push(await this.tasks.applyTrash(actor.id, state.id, true, tx, batchId));
          continue;
        }
        const changes = updateFor(change, state);
        if (!changes) continue;
        effects.push((await this.tasks.applyUpdate(actor, state.id, changes, tx, batchId)).after);
      }
    });
    return { before: answer };
  }

  /**
   * The way back: writes the tasks back to the states an earlier change answered with. A task
   * comes out of the trash, a check-off is taken back as by "Rückgängig" for one task, and
   * every other field that differs is set again.
   */
  async restore(actor: Actor, states: readonly BulkTaskState[]): Promise<BulkResult> {
    const given = [...new Map(states.map((state) => [state.id, state])).values()];
    const inTrash = await this.prisma.task.findMany({
      where: { id: { in: given.map((state) => state.id) }, deletedAt: { not: null } },
      select: { id: true, projectId: true },
    });
    const trashed = new Map(inTrash.map((task) => [task.id, task.projectId]));
    for (const state of given) {
      const project = trashed.get(state.id);
      // A task in the trash is the project's as much as one on the board: a stranger finds
      // neither (spec 4.1).
      if (project === undefined) await this.tasks.requireAccess(actor.id, state.id, "EDIT");
      else await this.projects.requireRole(actor.id, project, "EDIT", "Task not found");
    }
    const live = given.filter((state) => !trashed.has(state.id)).map((state) => state.id);
    const now = new Map((await this.states(actor, live)).map((state) => [state.id, state]));
    // A state answered to somebody who sees a task only through a further project names that
    // project, its column and place (A17): that is no move back into it.
    // Somebody who does not see a task's own project names only further projects they see;
    // any other project would be a move, which needs the own project.
    const [placed, seenHomes] = await Promise.all([
      this.prisma.taskPlacement.findMany({
        where: { taskId: { in: live } },
        select: { taskId: true, projectId: true },
      }),
      this.prisma.project.findMany({
        where: {
          id: { in: [...new Set([...now.values()].map((state) => state.projectId))] },
          ...this.projects.accessibleWhere(actor.id),
        },
        select: { id: true },
      }),
    ]);
    const seesHome = new Set(seenHomes.map((project) => project.id));
    const seenPlaces = new Set(
      (
        await this.prisma.project.findMany({
          where: {
            id: { in: [...new Set(placed.map((entry) => entry.projectId))] },
            // Archived meanwhile still names it: the user sees that project.
            ...this.projects.accessibleWhere(actor.id),
          },
          select: { id: true },
        })
      ).map((project) => project.id),
    );
    const wanted = given.map((state) => {
      const current = now.get(state.id);
      if (!current) return state;
      const further =
        seenPlaces.has(state.projectId) &&
        placed.some((entry) => entry.taskId === state.id && entry.projectId === state.projectId);
      if (further) return { ...state, projectId: current.projectId };
      if (!seesHome.has(current.projectId)) {
        throw new ApiError(
          403,
          "NEEDS_HOME_PROJECT",
          "Only possible with the right to edit the task's own project",
        );
      }
      return state;
    });
    const before = wanted.map((state) => now.get(state.id) ?? { ...state, trashed: true });
    const answer = await this.forReader(actor, before);
    const batchId = randomUUID();
    const boards = [
      ...wanted.map((state) => state.projectId),
      ...before.map((state) => state.projectId),
      ...placed.map((entry) => entry.projectId),
      ...trashed.values(),
    ];
    await this.retrying(async (tx, effects) => {
      await lockBoards(tx, boards);
      // Where the tasks that come back from another project go, worked out before any of
      // them is placed: among the cards that stayed, in the order they had.
      const places = await this.placesBack(
        tx,
        wanted.filter((state) => {
          const current = now.get(state.id);
          return !state.trashed && current !== undefined && current.projectId !== state.projectId;
        }),
      );
      for (const state of wanted) {
        if (trashed.has(state.id)) {
          if (!state.trashed) {
            effects.push(await this.tasks.applyTrash(actor.id, state.id, false, tx, batchId));
          }
          continue;
        }
        const current = now.get(state.id);
        if (!current) continue;
        if (state.trashed) {
          effects.push(await this.tasks.applyTrash(actor.id, state.id, true, tx, batchId));
          continue;
        }
        if (current.done && !state.done) {
          const undone = await this.tasks.applyUndoDone(
            actor,
            state.id,
            { columnId: state.columnId, position: state.position },
            tx,
          );
          effects.push(undone.after);
        }
        const changes: UpdateTaskRequest = {
          ...(state.done && !current.done ? { done: true } : {}),
          ...(sameDue(state.due, current.due) ? {} : { due: state.due }),
          ...(state.priority === current.priority ? {} : { priority: state.priority }),
          ...(sameSet(state.assigneeIds, current.assigneeIds)
            ? {}
            : { assigneeIds: [...state.assigneeIds] }),
          ...(sameSet(state.labelIds, current.labelIds) ? {} : { labelIds: [...state.labelIds] }),
          ...(state.projectId === current.projectId ? {} : { projectId: state.projectId }),
        };
        if (Object.keys(changes).length === 0) continue;
        effects.push((await this.tasks.applyUpdate(actor, state.id, changes, tx, batchId)).after);
      }
      // Back in their project: back to their columns and places too (spec 4.12).
      for (const place of places) {
        await this.tasks.placeBack(tx, place.id, place.columnId, place.index);
      }
    });
    return { before: answer };
  }

  /**
   * The places of tasks that come back into their columns: per column, the cards that are
   * there now and were before each task, plus the tasks of the same column that come back
   * before it. In the order they have to be placed.
   */
  private async placesBack(
    tx: Prisma.TransactionClient,
    returning: readonly BulkTaskState[],
  ): Promise<{ id: string; columnId: string; index: number }[]> {
    const ids = returning.map((state) => state.id);
    const byColumn = new Map<string, BulkTaskState[]>();
    for (const state of returning) {
      byColumn.set(state.columnId, [...(byColumn.get(state.columnId) ?? []), state]);
    }
    const places: { id: string; columnId: string; index: number }[] = [];
    for (const [columnId, group] of byColumn) {
      const stayed = await tx.task.findMany({
        where: { columnId, deletedAt: null, archivedAt: null, id: { notIn: ids } },
        select: { position: true },
      });
      const ordered = [...group].sort(
        (a, b) => a.position - b.position || a.id.localeCompare(b.id),
      );
      ordered.forEach((state, rank) => {
        const ahead = stayed.filter((task) => task.position < state.position).length;
        places.push({ id: state.id, columnId, index: ahead + rank });
      });
    }
    return places;
  }

  /**
   * The states as the actor may read them (A17): a task they see only through a further
   * project names that one, with its column and place there, never its own project.
   */
  private async forReader(
    actor: Actor,
    states: readonly BulkTaskState[],
  ): Promise<BulkTaskState[]> {
    if (states.length === 0) return [];
    const homes = new Set(
      (
        await this.prisma.project.findMany({
          where: {
            id: { in: [...new Set(states.map((state) => state.projectId))] },
            ...this.projects.accessibleWhere(actor.id),
          },
          select: { id: true },
        })
      ).map((project) => project.id),
    );
    const elsewhere = states.filter((state) => !homes.has(state.projectId));
    if (elsewhere.length === 0) return [...states];
    const places = await this.projects.placementsSeen(
      actor.id,
      elsewhere.map((state) => state.id),
    );
    return states.map((state) => {
      if (homes.has(state.projectId)) return state;
      const place = places.get(state.id)?.[0];
      return place
        ? { ...state, projectId: place.info.id, columnId: place.columnId, position: place.position }
        : state;
    });
  }

  /** The tasks as they are now, in the order given. */
  private async states(actor: Actor, ids: readonly string[]): Promise<BulkTaskState[]> {
    const rows = await this.prisma.task.findMany({
      where: { id: { in: [...ids] } },
      select: {
        id: true,
        projectId: true,
        columnId: true,
        position: true,
        done: true,
        dueDate: true,
        dueAt: true,
        priority: true,
        deletedAt: true,
        assignees: { select: { userId: true } },
        labels: { select: { labelId: true } },
      },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((id) => {
      const row = byId.get(id);
      if (!row) return [];
      const dueAt = row.dueAt?.toISOString() ?? null;
      const date = dueDay(
        { dueDate: row.dueDate?.toISOString().slice(0, 10) ?? null, dueAt, done: row.done },
        actor.timezone,
      );
      return [
        {
          id: row.id,
          projectId: row.projectId,
          columnId: row.columnId,
          position: row.position,
          done: row.done,
          due:
            date === null
              ? null
              : { date, time: row.dueAt ? timeInZone(row.dueAt, actor.timezone) : null },
          priority: row.priority,
          assigneeIds: row.assignees.map((entry) => entry.userId),
          labelIds: row.labels.map((entry) => entry.labelId),
          trashed: row.deletedAt !== null,
        },
      ];
    });
  }

  /**
   * Runs the changes in one transaction and tells the others once it has committed. When a
   * board moved between reading and locking, the whole change runs once more.
   */
  private async retrying(
    work: (tx: Prisma.TransactionClient, effects: Effect[]) => Promise<void>,
  ): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      const effects: Effect[] = [];
      try {
        await this.prisma.$transaction((tx) => work(tx, effects), {
          maxWait: 10_000,
          timeout: 60_000,
        });
      } catch (error) {
        if (!(error instanceof BoardChanged) && !gaveUp(error)) throw error;
        if (attempt > 0) {
          throw new ApiError(409, "TASK_MOVED", "The board keeps changing; try again");
        }
        continue;
      }
      for (const effect of effects) await effect();
      return;
    }
  }
}

function sameDue(a: BulkTaskState["due"], b: BulkTaskState["due"]): boolean {
  return a === null || b === null ? a === b : a.date === b.date && a.time === b.time;
}

/** What the change means for one task; null when it changes nothing there. */
function updateFor(change: Exclude<BulkChange, { kind: "trash" }>, task: BulkTaskState) {
  switch (change.kind) {
    case "done":
      return change.done === task.done ? null : { done: change.done };
    case "due":
      return sameDue(change.due, task.due) ? null : { due: change.due };
    case "priority":
      return change.priority === task.priority ? null : { priority: change.priority };
    case "assignee": {
      const has = task.assigneeIds.includes(change.userId);
      if (has === change.add) return null;
      return {
        assigneeIds: change.add
          ? [...task.assigneeIds, change.userId]
          : task.assigneeIds.filter((id) => id !== change.userId),
      };
    }
    case "label": {
      const has = task.labelIds.includes(change.labelId);
      if (has === change.add) return null;
      return {
        labelIds: change.add
          ? [...task.labelIds, change.labelId]
          : task.labelIds.filter((id) => id !== change.labelId),
      };
    }
    case "move":
      return change.projectId === task.projectId ? null : { projectId: change.projectId };
  }
}
