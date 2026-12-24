import { z } from "zod";

/**
 * Updates from the app (I10, docs/UPDATE.md). The API only leaves a request; a service on the
 * host does the work and reports back (scripts/updater.sh).
 */

/**
 * - idle: nothing to do, or a new version waits
 * - checking: the admin asked to look for a new version
 * - requested: an update was asked for, the service has not taken it yet
 * - running: the service is at work, see `step`
 * - done, failed: how the last run ended
 */
export const UPDATE_STATES = [
  "idle",
  "checking",
  "requested",
  "running",
  "done",
  "failed",
] as const;
export type UpdateState = (typeof UPDATE_STATES)[number];

/** The steps of an update in their order; "rollback" only when the new version does not start. */
export const UPDATE_STEPS = ["check", "build", "backup", "switch", "rollback"] as const;
export type UpdateStep = (typeof UPDATE_STEPS)[number];

/**
 * Why an update or a check failed. After all but ROLLBACK_FAILED and INTERRUPTED Hakerl runs
 * with the version from before. NO_ANSWER: the service did not take the request.
 */
export const UPDATE_ERRORS = [
  "FETCH",
  "LOCAL_CHANGES",
  "DISK",
  "BUILD",
  "BACKUP",
  "ROLLED_BACK",
  "ROLLBACK_FAILED",
  "INTERRUPTED",
  "NO_ANSWER",
] as const;
export type UpdateErrorCode = (typeof UPDATE_ERRORS)[number];

/** GET /api/system/update, for admins. */
export interface UpdateInfo {
  /** Whether the service on the host is set up; without it there is only the way by hand. */
  readonly configured: boolean;
  /** The version that runs, e.g. "1.11.0". */
  readonly version: string;
  /** The new version that waits, or null. */
  readonly available: string | null;
  /** What is new since the version that runs: Markdown from CHANGELOG.md, "" without one. */
  readonly changelog: string;
  readonly checkedAt: string | null;
  readonly state: UpdateState;
  readonly step: UpdateStep | null;
  readonly error: UpdateErrorCode | null;
  /** The versions of the last or the running update. */
  readonly from: string | null;
  readonly to: string | null;
  readonly finishedAt: string | null;
}

/**
 * POST /api/system/update. Asks for the password again, and for the code where there is a
 * second factor: an update changes the whole installation.
 */
export const startUpdateSchema = z.strictObject({
  /** The version the admin saw; refused when another one waits by now. */
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  password: z.string().min(1).max(500),
  code: z.string().trim().min(1).max(64).optional(),
});
export type StartUpdateRequest = z.infer<typeof startUpdateSchema>;
