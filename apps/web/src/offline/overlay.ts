import { zonedTimeToInstant } from "@hakerl/shared";
import type {
  BoardInfo,
  CurrentUser,
  LabelInfo,
  MyDayInfo,
  TaskDetails,
  TaskSummary,
  ViewTask,
} from "@hakerl/shared";

import type { NewTaskEntry, OutboxEntry } from "./types";

// What the outbox means for the answers of the server (H2): a task that is not sent yet stands
// in the lists like any other, and a tick that is not sent yet is a tick.

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
export const BOARD = new RegExp(`^/projects/(${UUID})/board$`);
export const TASK = new RegExp(`^/tasks/(${UUID})$`);

/** What the overlay has to know besides the entries. */
export interface OverlayContext {
  readonly user: CurrentUser;
  /** Name of a project, as far as this device knows it. */
  readonly projectName: (projectId: string) => string;
}

/** A task that is not sent yet, as the lists show it. */
export function unsentTask(
  entry: NewTaskEntry,
  user: CurrentUser,
  place: { columnId: string; position: number } = { columnId: "", position: 0 },
): TaskSummary {
  const { body } = entry;
  return {
    id: entry.id,
    projectId: entry.projectId,
    columnId: body.columnId ?? place.columnId,
    title: body.title,
    done: entry.done ?? false,
    position: place.position,
    dueDate: body.due?.date ?? null,
    dueAt: body.due?.time
      ? zonedTimeToInstant(body.due.date, body.due.time, user.timezone).toISOString()
      : null,
    priority: body.priority ?? "NONE",
    starred: false,
    // Only the names of oneself are known for sure without asking.
    assignees: (body.assigneeIds ?? []).includes(user.id)
      ? [{ id: user.id, name: user.name, initials: user.initials }]
      : [],
    labels: [] satisfies LabelInfo[],
    subtaskCount: 0,
    subtaskDoneCount: 0,
    attachmentCount: 0,
    commentCount: 0,
    archivedAt: null,
    recurring: false,
    customer: null,
  };
}

/** The same task, opened. */
export function unsentDetails(entry: NewTaskEntry, context: OverlayContext): TaskDetails {
  const at = new Date(entry.at).toISOString();
  const { user } = context;
  return {
    ...unsentTask(entry, user),
    description: entry.body.description,
    doneAt: entry.done ? at : null,
    creator: { id: user.id, name: user.name, initials: user.initials },
    createdAt: at,
    updatedAt: at,
    subtasks: [],
    attachments: [],
    recurrence: null,
    nextTask: null,
    customerInherited: false,
    projectArchived: false,
    projectName: context.projectName(entry.projectId),
    role: "EDIT",
  };
}

function viewTask(entry: NewTaskEntry, context: OverlayContext): ViewTask {
  return {
    ...unsentTask(entry, context.user),
    projectName: context.projectName(entry.projectId),
    projectColor: null,
    role: "EDIT",
  };
}

/** The answer to `path` with everything the outbox still holds. */
export function overlay(
  path: string,
  data: unknown,
  outbox: readonly OutboxEntry[],
  context: OverlayContext,
): unknown {
  // What the server refused is no longer shown as if it were there: it waits in the outbox.
  const entries = outbox.filter((entry) => !entry.problem);
  if (entries.length === 0) return data;
  const created = entries.filter((entry) => entry.kind === "create");
  const ticks = new Map(
    entries.flatMap((entry) => (entry.kind === "done" ? [[entry.taskId, entry.done]] : [])),
  );
  const ticked = <T extends TaskSummary>(task: T): T => {
    const done = ticks.get(task.id);
    return done === undefined || done === task.done ? task : { ...task, done };
  };

  const board = BOARD.exec(path);
  if (board) {
    const info = data as BoardInfo;
    const doneColumn = info.columns.find((column) => column.done);
    const first = info.columns[0];
    // Ticked off, a card stands in the done column, opened again in the first one (C11).
    const tasks = info.tasks.map((task) => {
      const next = ticked(task);
      if (next === task || !doneColumn || !first) return next;
      if (next.done) return { ...next, columnId: doneColumn.id, position: -1 };
      return task.columnId === doneColumn.id ? { ...next, columnId: first.id } : next;
    });
    let position = Math.max(0, ...info.tasks.map((task) => task.position));
    for (const entry of created) {
      if (entry.projectId !== board[1] || !first) continue;
      position += 1;
      const task = unsentTask(entry, context.user, { columnId: first.id, position });
      tasks.push(task.done && doneColumn ? { ...task, columnId: doneColumn.id } : task);
    }
    return { ...info, tasks };
  }

  if (path === "/my-day") {
    const info = data as MyDayInfo;
    const mine = created.filter((entry) => entry.myDay !== undefined);
    return {
      ...info,
      tasks: [...info.tasks.map(ticked), ...mine.map((entry) => viewTask(entry, context))],
    };
  }

  const view = /^\/views\/(today|planned|important|assigned|overdue)$/.exec(path)?.[1];
  if (view) {
    // The views hold open tasks only (B2).
    const open = (data as ViewTask[]).map(ticked).filter((task) => !task.done);
    if (view !== "assigned") return open;
    const mine = created.filter(
      (entry) => !entry.done && entry.body.assigneeIds?.includes(context.user.id),
    );
    return [...open, ...mine.map((entry) => viewTask(entry, context))];
  }

  const task = TASK.exec(path);
  if (task) {
    const details = data as TaskDetails;
    const next = ticked(details);
    return next === details
      ? details
      : { ...next, doneAt: next.done ? new Date().toISOString() : null };
  }
  return data;
}
