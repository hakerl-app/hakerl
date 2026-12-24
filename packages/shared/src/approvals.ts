import { z } from "zod";

import type { UserSummary } from "./directory.js";

// Approvals (D13): one person asks another for a clear yes or no about a task. At most one is
// open per task; a decision is final, and all of them stay with the task.

export const APPROVAL_STATES = ["PENDING", "GRANTED", "REFUSED", "WITHDRAWN"] as const;
export type ApprovalState = (typeof APPROVAL_STATES)[number];
/** What a card shows: the state of the newest approval that was not withdrawn. */
export type ApprovalSign = Exclude<ApprovalState, "WITHDRAWN">;

/** Length of the question and of the remark. */
export const APPROVAL_TEXT_MAX = 500;

export interface ApprovalInfo {
  readonly id: string;
  readonly state: ApprovalState;
  /** Null once the account is deleted (I6). */
  readonly askedBy: UserSummary | null;
  readonly decider: UserSummary | null;
  /** What is to be decided; may be empty. */
  readonly question: string;
  readonly askedAt: string;
  /** When it was decided or withdrawn; null while it is open. */
  readonly closedAt: string | null;
  /** What the decider added; never empty for REFUSED. */
  readonly remark: string;
  /** The current user is the one who was asked, and it is still open. */
  readonly canDecide: boolean;
  /** The current user may take the open request back. */
  readonly canWithdraw: boolean;
}

/** An approval that waits for the current user, as "Mein Tag" lists it. */
export interface WaitingApproval {
  readonly id: string;
  readonly taskId: string;
  readonly title: string;
  readonly askedBy: UserSummary | null;
  readonly question: string;
  readonly askedAt: string;
}

/** Body of POST /api/tasks/:id/approvals. */
export const askApprovalSchema = z.strictObject({
  deciderId: z.uuid(),
  question: z.string().trim().max(APPROVAL_TEXT_MAX).default(""),
});
export type AskApprovalRequest = z.infer<typeof askApprovalSchema>;

/** Body of POST /api/approvals/:id/decision: a no needs its reason. */
export const decideApprovalSchema = z
  .strictObject({
    decision: z.enum(["GRANTED", "REFUSED"]),
    remark: z.string().trim().max(APPROVAL_TEXT_MAX).default(""),
  })
  .refine(({ decision, remark }) => decision === "GRANTED" || remark !== "", {
    error: "must say why",
    path: ["remark"],
  });
export type DecideApprovalRequest = z.infer<typeof decideApprovalSchema>;
