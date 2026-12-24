import type { TaskPriority } from "./tasks.js";

/**
 * The Eisenhower matrix (B10, spec 4.18): four fields by two properties every task has
 * already. Important means the star, urgent means the priority "Hoch". No new field: moving a
 * task between fields changes star and priority for everybody.
 */
export const QUADRANTS = ["now", "plan", "delegate", "later"] as const;
export type Quadrant = (typeof QUADRANTS)[number];

/** At most so many tasks in the matrix of one user. */
export const MATRIX_LIMIT = 500;

interface Sortable {
  readonly starred: boolean;
  readonly priority: TaskPriority;
}

/** The field of a task: important (star) and urgent (priority "Hoch"). */
export function quadrantOf(task: Sortable): Quadrant {
  const urgent = task.priority === "HIGH";
  if (task.starred) return urgent ? "now" : "plan";
  return urgent ? "delegate" : "later";
}

/**
 * What changes when a task goes into a field: only the fields that differ. "Sofort tun" and
 * "Abgeben" make it "Hoch"; "Planen" and "Später" turn "Hoch" into "Mittel" and keep any other
 * priority.
 */
export function quadrantChange(
  task: Sortable,
  quadrant: Quadrant,
): { starred?: boolean; priority?: TaskPriority } {
  const starred = quadrant === "now" || quadrant === "plan";
  const urgent = quadrant === "now" || quadrant === "delegate";
  const priority: TaskPriority = urgent
    ? "HIGH"
    : task.priority === "HIGH"
      ? "MEDIUM"
      : task.priority;
  return {
    ...(task.starred === starred ? {} : { starred }),
    ...(task.priority === priority ? {} : { priority }),
  };
}
