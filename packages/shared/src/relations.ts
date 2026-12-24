import { z } from "zod";

// Dependencies of tasks (A14, spec 4.11): one task waits for another (predecessor and
// successor), belongs to another, or is a duplicate of it. Also across projects. A user sees a
// relation only when they see both tasks.

/**
 * The kind of a relation as one of its two tasks sees it. "WAITS_FOR": this task waits for
 * the other one, its predecessor. "BLOCKS": the other one waits for this one. "RELATES":
 * "gehört zu", the same from both sides. "DUPLICATE_OF": this task is a duplicate of the
 * other one; "DUPLICATED_BY": the other one is a duplicate of this one.
 */
export const RELATION_KINDS = [
  "WAITS_FOR",
  "BLOCKS",
  "RELATES",
  "DUPLICATE_OF",
  "DUPLICATED_BY",
] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

/** A relation of a task, with the other task as far as the user may see it. */
export interface TaskRelationInfo {
  readonly id: string;
  readonly kind: RelationKind;
  readonly task: {
    readonly id: string;
    readonly title: string;
    readonly projectId: string;
    readonly projectName: string;
    readonly done: boolean;
    /** Calendar day ("YYYY-MM-DD"), or null. */
    readonly dueDate: string | null;
    readonly dueAt: string | null;
  };
}

/** Body of POST /api/tasks/:id/relations: how this task relates to the other one. */
export const createRelationRequestSchema = z.strictObject({
  kind: z.enum(RELATION_KINDS),
  taskId: z.uuid(),
});
export type CreateRelationRequest = z.infer<typeof createRelationRequestSchema>;

/** A predecessor on a board (C12): the task `toId` waits for the task `fromId`. */
export interface Dependency {
  readonly fromId: string;
  readonly toId: string;
}

/** The most relations one task may have. */
export const RELATIONS_MAX = 50;
