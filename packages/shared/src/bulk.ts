import { z } from "zod";

import { dueInputSchema } from "./due.js";
import { TASK_PRIORITIES } from "./tasks.js";

// Changing many tasks at once (G4): one change for up to BULK_MAX tasks, all or nothing.
// - Every task needs "Bearbeiten"; one the user cannot see makes the whole request "not found".
// - The answer holds each task as it was before, so that "Rückgängig" writes it back with a
//   second request.

/** Most tasks one change takes. */
export const BULK_MAX = 100;

/** The one change of a request, for every task in it. */
export const bulkChangeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("done"), done: z.boolean() }),
  /** A due date in the user's own time zone, or null to remove it. */
  z.strictObject({ kind: z.literal("due"), due: dueInputSchema.nullable() }),
  z.strictObject({ kind: z.literal("priority"), priority: z.enum(TASK_PRIORITIES) }),
  /** A person made responsible (`add`) or no longer. */
  z.strictObject({ kind: z.literal("assignee"), userId: z.uuid(), add: z.boolean() }),
  z.strictObject({ kind: z.literal("label"), labelId: z.uuid(), add: z.boolean() }),
  /** Into another project or list, to the end of its first column. */
  z.strictObject({ kind: z.literal("move"), projectId: z.uuid() }),
  z.strictObject({ kind: z.literal("trash") }),
]);
export type BulkChange = z.infer<typeof bulkChangeSchema>;

/** A task as it was before a change: what "Rückgängig" writes back. */
export const bulkTaskStateSchema = z.strictObject({
  id: z.uuid(),
  projectId: z.uuid(),
  columnId: z.uuid(),
  /** Its place in the column, as stored. */
  position: z.number().int().min(0).max(1_000_000),
  done: z.boolean(),
  /** Day and time on the clock of the user who changed it, or none. */
  due: dueInputSchema.nullable(),
  priority: z.enum(TASK_PRIORITIES),
  assigneeIds: z.array(z.uuid()).max(50),
  labelIds: z.array(z.uuid()).max(50),
  trashed: z.boolean(),
});
export type BulkTaskState = z.infer<typeof bulkTaskStateSchema>;

/** Body of POST /api/tasks/bulk: a change for these tasks, or the way back to states. */
export const bulkRequestSchema = z.union([
  z.strictObject({
    taskIds: z.array(z.uuid()).min(1).max(BULK_MAX),
    change: bulkChangeSchema,
  }),
  z.strictObject({ restore: z.array(bulkTaskStateSchema).min(1).max(BULK_MAX) }),
]);
export type BulkRequest = z.infer<typeof bulkRequestSchema>;

/** The answer: every task of the request as it was before. */
export interface BulkResult {
  readonly before: readonly BulkTaskState[];
}
