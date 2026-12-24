import type { DueInput, TaskSummary, UpdateTaskRequest } from "@hakerl/shared";

import { startAfterDrop } from "@/board/calendar-move";

/** The change that gives a task this due date; its start moves along (A3). */
export function dueChanges(
  task: TaskSummary,
  due: DueInput | null,
  timeZone: string,
): UpdateTaskRequest {
  // As with a drop in the calendar: a due date before the start would be refused.
  const start = startAfterDrop(task, due, timeZone);
  return { due, ...(start === undefined ? {} : { start }) };
}
