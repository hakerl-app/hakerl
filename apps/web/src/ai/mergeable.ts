import type { TaskSummary } from "@hakerl/shared";

/** Whether a task can take part in "Zusammenführen" (K14) at all; the server checks the rest. */
export const mergeable = (task: Pick<TaskSummary, "done" | "recurring">) =>
  !task.done && !task.recurring;
