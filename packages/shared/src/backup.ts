/** A good backup older than this is no fresh one any more: a nightly one was missed (I11). */
export const BACKUP_MAX_AGE_HOURS = 36;

/**
 * What is known about the backups of the server (I11):
 * - NEVER: no run was ever seen
 * - OK: the last run was good, and not too long ago
 * - FAILED: the last run failed
 * - OLD: the last run was good, but it is older than BACKUP_MAX_AGE_HOURS
 */
export type BackupState = "NEVER" | "OK" | "FAILED" | "OLD";

/** GET /api/system/backup, for admins. */
export interface BackupInfo {
  readonly state: BackupState;
  /** The last run, good or not. */
  readonly ranAt: string | null;
  /** The last good run and the size of its archive. */
  readonly goodAt: string | null;
  readonly goodBytes: number | null;
}
