import type { ViewTask } from "@hakerl/shared";

/** The second line of a row across projects: the name of the project and its colour (C15). */
export interface RowContext {
  readonly text: string;
  readonly color?: string | null | undefined;
}

/** The project a task comes from, with the dot of its colour. */
export const projectContext = (
  task: Pick<ViewTask, "projectName" | "projectColor">,
): RowContext => ({
  text: task.projectName,
  color: task.projectColor ?? null,
});
