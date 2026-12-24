import { z } from "zod";

// Columns of a board (C1, spec 4.4): freely named, their order is stored on the
// server and is the same for everybody. Lists and the inbox have one fixed column.

/** Most columns one project can have. */
export const COLUMNS_PER_PROJECT = 20;

const columnNameSchema = z.string().trim().min(1).max(60);

/** The highest limit of open cards a column can have (C13). */
export const COLUMN_LIMIT_MAX = 99;
/** A limit of open cards (C13): 1 to 99, or null for none. */
export const columnLimitSchema = z.number().int().min(1).max(COLUMN_LIMIT_MAX).nullable();

/** Body of POST /api/projects/:id/columns: a new column at the end. */
export const createColumnRequestSchema = z.strictObject({ name: columnNameSchema });
export type CreateColumnRequest = z.infer<typeof createColumnRequestSchema>;

/** Body of PATCH /api/columns/:id. */
export const updateColumnRequestSchema = z.strictObject({
  name: columnNameSchema.optional(),
  /** New place among the columns of the project, 0 = first. A place past the end means the end. */
  position: z.number().int().min(0).max(COLUMNS_PER_PROJECT).optional(),
  /**
   * Makes this column the done column of the project (C11), or takes the mark off. Marking a
   * column takes the mark off the one that had it. The tasks that are there do not change.
   */
  done: z.boolean().optional(),
  /**
   * At most so many open cards (C13), or null for none. Shown on the board, never enforced. Not
   * on the done column; making a column the done column takes its limit off.
   */
  limit: columnLimitSchema.optional(),
});
export type UpdateColumnRequest = z.infer<typeof updateColumnRequestSchema>;

/** How full a column is against its limit (C13): under, reached or over it. */
export type ColumnLoadState = "under" | "reached" | "over";

/**
 * The open cards of a column against its limit (C13): open counts the cards that are not done,
 * done those that are (a column without the done mark can hold some). Without a limit there is
 * no state.
 */
export function columnLoad(
  column: { readonly id: string; readonly limit?: number | null },
  tasks: readonly { readonly columnId: string; readonly done: boolean }[],
): { open: number; done: number; limit: number | null; state: ColumnLoadState | null } {
  let open = 0;
  let done = 0;
  for (const task of tasks) {
    if (task.columnId !== column.id) continue;
    if (task.done) done += 1;
    else open += 1;
  }
  const limit = column.limit ?? null;
  const state =
    limit === null ? null : open > limit ? "over" : open === limit ? "reached" : "under";
  return { open, done, limit, state };
}
