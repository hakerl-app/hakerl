import {
  addDays,
  type AutomationAction,
  type AutomationActionResult,
  type AutomationSkipReason,
  type ButtonUndo,
  dateInZone,
  type DueInput,
  timeInZone,
  type TaskPriority,
  type UpdateTaskRequest,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { CommentsService } from "../comments/comments.service.js";
import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { lockBoards } from "../projects/board-lock.js";
import { ProjectsService } from "../projects/projects.service.js";
import { gaveUp } from "../tasks/bulk.service.js";
import type { EventVia } from "../tasks/history.service.js";
import { type Actor, BoardChanged, TasksService } from "../tasks/tasks.service.js";

/** Where the actions come from: a button or a rule of this project, or the form (E3–E5). */
export interface AutomationSource {
  /** The project the button or rule belongs to; its columns are the ones it names. */
  readonly projectId: string;
  readonly via: EventVia;
}

/** The task as it was before the actions, as the one who set them off reads it. */
interface Before {
  readonly done: boolean;
  /** The column and stored place of its card on the board of the button's project. */
  readonly columnId: string;
  readonly position: number;
  readonly priority: TaskPriority;
  /** Day and time on the clock of who set the actions off, or none. */
  readonly due: DueInput | null;
  readonly assigneeIds: readonly string[];
  readonly labelIds: readonly string[];
}

/** What a list of actions did. */
export interface AutomationOutcome {
  readonly results: readonly AutomationActionResult[];
  /**
   * The way back (E4): what the actions changed, as it was before; null when they changed
   * nothing.
   */
  readonly undo: ButtonUndo | null;
}

/** The task as the actions need it, read in their transaction. */
interface TaskState {
  readonly projectId: string;
  readonly columnId: string;
  readonly position: number;
  readonly done: boolean;
  readonly startDate: Date | null;
  readonly dueDate: Date | null;
  readonly dueAt: Date | null;
  readonly priority: TaskPriority;
  readonly assigneeIds: readonly string[];
  readonly labelIds: readonly string[];
  /** Further projects that are not archived (A17), with the card's place there. */
  readonly placements: readonly { projectId: string; columnId: string; position: number }[];
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((entry) => b.includes(entry));

/**
 * The actions of buttons and rules (E3, E4, spec 4.20). A list of actions becomes one
 * change of the task through TasksService.applyUpdate, so rights, history, notifications,
 * webhooks, live events and the done column work as for a change by hand. Comments are written
 * in the same transaction. An action that cannot be carried out any more (a label deleted, a
 * person without access) is left out and named; the others are carried out.
 *
 * Nothing here gives more rights than the person who sets the actions off has: the task needs
 * "Bearbeiten", a column only counts on a board they see.
 */
@Injectable()
export class AutomationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly comments: CommentsService,
    private readonly projects: ProjectsService,
    private readonly live: LiveEventsService,
  ) {}

  /**
   * Carries the actions out in a transaction of their own and tells the others once it has
   * committed. A task the actor cannot see is "not found", one they only read "forbidden".
   */
  async run(
    actor: Actor,
    taskId: string,
    actions: readonly AutomationAction[],
    source: AutomationSource,
  ): Promise<AutomationOutcome> {
    await this.tasks.requireAccess(actor.id, taskId, "EDIT");
    for (let attempt = 0; ; attempt += 1) {
      const effects: (() => Promise<void>)[] = [];
      try {
        const outcome = await this.prisma.$transaction(
          async (tx) => {
            // Every board of the task first, in the fixed order: a check-off or a move changes
            // them, and the steps below must see the state that holds.
            await lockBoards(tx, await this.boardsOf(tx, taskId));
            return this.apply(tx, actor, taskId, actions, source, effects);
          },
          { maxWait: 10_000, timeout: 60_000 },
        );
        for (const effect of effects) await effect();
        return outcome;
      } catch (error) {
        if (!(error instanceof BoardChanged) && !gaveUp(error)) throw error;
        if (attempt > 0) {
          throw new ApiError(409, "TASK_MOVED", "The board keeps changing; try again");
        }
      }
    }
  }

  /**
   * Carries the actions out in the transaction given, which holds the locks of the task's
   * boards. What tells the others after the commit goes into `effects`.
   */
  async apply(
    tx: Prisma.TransactionClient,
    actor: Actor,
    taskId: string,
    actions: readonly AutomationAction[],
    source: AutomationSource,
    effects: (() => Promise<void>)[],
  ): Promise<AutomationOutcome> {
    const task = await this.state(tx, taskId);
    const before = this.before(task, actor, source.projectId);
    const results: AutomationActionResult[] = [];
    const skip = (action: AutomationAction, reason: AutomationSkipReason) =>
      results.push({ kind: action.kind, skipped: reason });
    const carried = (action: AutomationAction) =>
      results.push({ kind: action.kind, skipped: null });

    // What the task may get: people with access to one of its projects, labels that exist,
    // columns of the board the button or rule belongs to, if the actor sees that board.
    const people = new Set((await this.projects.peopleOfTask(taskId)).map((person) => person.id));
    const labelIds = actions.flatMap((action) =>
      action.kind === "ADD_LABEL" || action.kind === "REMOVE_LABEL" ? [action.labelId] : [],
    );
    const labels = new Set(
      (await tx.label.findMany({ where: { id: { in: labelIds } }, select: { id: true } })).map(
        (label) => label.id,
      ),
    );
    const board = await this.boardOf(tx, actor, task, source.projectId);

    const assignees = [...task.assigneeIds];
    const taskLabels = [...task.labelIds];
    let priority = task.priority;
    let due: DueInput | null | undefined;
    let checkOff = false;
    let columnId: string | undefined;
    const comments: string[] = [];
    const today = dateInZone(new Date(), actor.timezone);
    // Checked off in the same breath, or done already: a move must not open it again.
    const checksOff = actions.some((action) => action.kind === "CHECK_OFF");

    for (const action of actions) {
      switch (action.kind) {
        case "ASSIGN":
          // Somebody assigned already stays, also without access (as by hand).
          if (!assignees.includes(action.userId)) {
            if (!people.has(action.userId)) {
              skip(action, "ASSIGNEE_WITHOUT_ACCESS");
              continue;
            }
            assignees.push(action.userId);
          }
          carried(action);
          continue;
        case "ADD_LABEL":
        case "REMOVE_LABEL": {
          if (!labels.has(action.labelId)) {
            skip(action, "UNKNOWN_LABEL");
            continue;
          }
          const at = taskLabels.indexOf(action.labelId);
          if (action.kind === "ADD_LABEL" && at < 0) taskLabels.push(action.labelId);
          if (action.kind === "REMOVE_LABEL" && at >= 0) taskLabels.splice(at, 1);
          carried(action);
          continue;
        }
        case "SET_PRIORITY":
          priority = action.priority;
          carried(action);
          continue;
        case "SET_DUE": {
          const date = addDays(today, action.days);
          // A start after the due date is refused by hand too (A3).
          const start = task.startDate?.toISOString().slice(0, 10) ?? null;
          if (start !== null && start > date) {
            skip(action, "START_AFTER_DUE");
            continue;
          }
          due = { date, time: null };
          carried(action);
          continue;
        }
        case "CHECK_OFF":
          checkOff = !task.done;
          carried(action);
          continue;
        case "MOVE_TO_COLUMN": {
          if (board === null) {
            skip(action, "NOT_ON_BOARD");
            continue;
          }
          const column = board.columns.find((entry) => entry.id === action.columnId);
          if (!column) {
            skip(action, "COLUMN_GONE");
            continue;
          }
          // Checked off in the same breath: the card goes to the done column of that board.
          const doneColumn = board.columns.find((entry) => entry.isDone);
          if (checksOff && doneColumn && !column.isDone) {
            skip(action, "DONE_COLUMN");
            continue;
          }
          columnId = action.columnId;
          carried(action);
          continue;
        }
        case "COMMENT":
          comments.push(action.body);
          carried(action);
          continue;
      }
    }

    const changes: UpdateTaskRequest = {
      ...(sameSet(assignees, task.assigneeIds) ? {} : { assigneeIds: assignees }),
      ...(sameSet(taskLabels, task.labelIds) ? {} : { labelIds: taskLabels }),
      ...(priority === task.priority ? {} : { priority }),
      ...(due === undefined || sameDue(due, before.due) ? {} : { due }),
      ...(checkOff ? { done: true } : {}),
      ...(columnId === undefined || columnId === board?.cardColumn ? {} : { columnId }),
    };
    if (Object.keys(changes).length > 0) {
      const applied = await this.tasks.applyUpdate(
        actor,
        taskId,
        changes,
        tx,
        undefined,
        source.via,
      );
      effects.push(applied.after);
    }
    const commentIds: string[] = [];
    const told: string[] = [];
    for (const body of comments) {
      const written = await this.comments.applyCreate(tx, {
        userId: actor.id,
        taskId,
        projectId: task.projectId,
        body,
        via: source.via,
      });
      commentIds.push(written.id);
      told.push(...written.told);
    }
    if (commentIds.length > 0) {
      effects.push(() => {
        this.live.project(task.projectId, [taskId]);
        this.live.notifications(told);
        return Promise.resolve();
      });
    }
    if (Object.keys(changes).length === 0 && commentIds.length === 0) {
      return { results, undo: null };
    }
    const moved = changes.done !== undefined || changes.columnId !== undefined;
    return {
      results,
      undo: {
        projectId: source.projectId,
        ...(moved
          ? {
              done: before.done,
              place: { columnId: before.columnId, position: before.position },
            }
          : {}),
        ...(changes.priority === undefined ? {} : { priority: before.priority }),
        ...(changes.due === undefined ? {} : { due: before.due }),
        ...(changes.assigneeIds === undefined ? {} : { assigneeIds: [...before.assigneeIds] }),
        ...(changes.labelIds === undefined ? {} : { labelIds: [...before.labelIds] }),
        commentIds,
      },
    };
  }

  /**
   * The way back of a button (E4, spec 4.20): what its steps changed goes back to how
   * it was, as by hand and with the same rights; the comments it wrote go again. A check-off is
   * taken back as by "Rückgängig" (V52). What others changed meanwhile stays.
   */
  async undo(actor: Actor, taskId: string, undo: ButtonUndo): Promise<void> {
    const { projectId } = await this.tasks.requireAccess(actor.id, taskId, "EDIT");
    for (let attempt = 0; ; attempt += 1) {
      const effects: (() => Promise<void>)[] = [];
      try {
        await this.prisma.$transaction(
          async (tx) => {
            await lockBoards(tx, await this.boardsOf(tx, taskId));
            await this.applyUndo(tx, actor, taskId, undo, effects);
          },
          { maxWait: 10_000, timeout: 60_000 },
        );
        for (const effect of effects) await effect();
        if (undo.commentIds.length > 0) this.live.project(projectId, [taskId]);
        return;
      } catch (error) {
        if (!(error instanceof BoardChanged) && !gaveUp(error)) throw error;
        if (attempt > 0) {
          throw new ApiError(409, "TASK_MOVED", "The board keeps changing; try again");
        }
      }
    }
  }

  private async applyUndo(
    tx: Prisma.TransactionClient,
    actor: Actor,
    taskId: string,
    undo: ButtonUndo,
    effects: (() => Promise<void>)[],
  ): Promise<void> {
    const task = await this.state(tx, taskId);
    await this.comments.applyRemoveOwn(tx, {
      userId: actor.id,
      taskId,
      projectId: task.projectId,
      commentIds: undo.commentIds,
    });
    // A check-off goes back as by "Rückgängig", to the card's old place.
    let placed = false;
    if (undo.done === false && task.done && undo.place) {
      effects.push((await this.tasks.applyUndoDone(actor, taskId, undo.place, tx)).after);
      placed = true;
    }
    const changes: UpdateTaskRequest = {
      ...(undo.done === true && !task.done ? { done: true } : {}),
      ...(undo.priority === undefined ? {} : { priority: undo.priority }),
      ...(undo.due === undefined ? {} : { due: undo.due }),
      ...(undo.assigneeIds === undefined ? {} : { assigneeIds: [...undo.assigneeIds] }),
      ...(undo.labelIds === undefined ? {} : { labelIds: [...undo.labelIds] }),
    };
    if (Object.keys(changes).length > 0) {
      effects.push((await this.tasks.applyUpdate(actor, taskId, changes, tx)).after);
    }
    if (undo.place && !placed) {
      // Back to its column and place on that board: before the first card that stood behind
      // it, by the stored order.
      const { columnId, position } = undo.place;
      const shown = { deletedAt: null, archivedAt: null };
      const own = await tx.task.count({
        where: { columnId, id: { not: taskId }, ...shown, position: { lt: position } },
      });
      const others = await tx.taskPlacement.count({
        where: { columnId, taskId: { not: taskId }, task: shown, position: { lt: position } },
      });
      const applied = await this.tasks.applyUpdate(
        actor,
        taskId,
        { columnId, position: own + others },
        tx,
      );
      effects.push(applied.after);
    }
  }

  /** The projects whose boards the task stands on: its own and the further ones (A17). */
  private async boardsOf(tx: Prisma.TransactionClient, taskId: string): Promise<string[]> {
    const task = await tx.task.findFirst({
      where: { id: taskId, deletedAt: null },
      select: { projectId: true, placements: { select: { projectId: true } } },
    });
    if (!task) throw new ApiError(404, "NOT_FOUND", "Task not found");
    return [task.projectId, ...task.placements.map((entry) => entry.projectId)];
  }

  private async state(tx: Prisma.TransactionClient, taskId: string): Promise<TaskState> {
    const task = await tx.task.findFirst({
      where: { id: taskId, deletedAt: null },
      select: {
        projectId: true,
        columnId: true,
        position: true,
        done: true,
        startDate: true,
        dueDate: true,
        dueAt: true,
        priority: true,
        assignees: { select: { userId: true } },
        labels: { select: { labelId: true } },
        placements: {
          where: { project: { deletedAt: null, archivedAt: null } },
          select: { projectId: true, columnId: true, position: true },
        },
      },
    });
    if (!task) throw new ApiError(404, "NOT_FOUND", "Task not found");
    return {
      ...task,
      assigneeIds: task.assignees.map((entry) => entry.userId),
      labelIds: task.labels.map((entry) => entry.labelId),
    };
  }

  /**
   * The board of the button's or rule's project as far as the task stands on it and the actor
   * sees it (A17): its columns and the column of the card there. Null otherwise.
   */
  private async boardOf(
    tx: Prisma.TransactionClient,
    actor: Actor,
    task: TaskState,
    projectId: string,
  ): Promise<{
    cardColumn: string;
    columns: { id: string; isDone: boolean }[];
  } | null> {
    const cardColumn =
      projectId === task.projectId
        ? task.columnId
        : task.placements.find((entry) => entry.projectId === projectId)?.columnId;
    if (cardColumn === undefined) return null;
    const seen = await tx.project.count({
      where: { id: projectId, ...this.projects.activeWhere(actor.id) },
    });
    if (seen === 0) return null;
    const columns = await tx.column.findMany({
      where: { projectId },
      orderBy: [{ position: "asc" }, { id: "asc" }],
      select: { id: true, isDone: true },
    });
    return { cardColumn, columns };
  }

  /** The task before the actions, its card as it lies on the board of the source project. */
  private before(task: TaskState, actor: Actor, projectId: string): Before {
    const placement = task.placements.find((entry) => entry.projectId === projectId);
    const card = placement ?? { columnId: task.columnId, position: task.position };
    const date = task.dueAt
      ? dateInZone(task.dueAt, actor.timezone)
      : (task.dueDate?.toISOString().slice(0, 10) ?? null);
    return {
      done: task.done,
      columnId: card.columnId,
      position: card.position,
      priority: task.priority,
      due:
        date === null
          ? null
          : { date, time: task.dueAt ? timeInZone(task.dueAt, actor.timezone) : null },
      assigneeIds: task.assigneeIds,
      labelIds: task.labelIds,
    };
  }
}

function sameDue(a: DueInput | null, b: DueInput | null): boolean {
  return a === null || b === null ? a === b : a.date === b.date && a.time === b.time;
}
