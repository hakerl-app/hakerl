import { z } from "zod";

/**
 * Audit log (I5): who did what and when, for sign-ins, rights and deletions. It holds ids,
 * field names and values of roles and switches; never titles, texts, passwords, keys or
 * tokens (plan, Grundsätze).
 *
 * The kinds of all of Phase 13 stand here at once, so that later steps need no change of the
 * enum in the database. Each feature writes its own kinds in its own step.
 */
export const AUDIT_EVENT_KINDS = [
  // Signing in and the own account (step 2).
  "LOGIN_SUCCEEDED",
  "LOGIN_FAILED",
  "ACCOUNT_LOCKED",
  "RECOVERY_CODE_USED",
  "LOGOUT",
  "SESSION_REVOKED",
  "PASSWORD_CHANGED",
  "TWO_FACTOR_ENABLED",
  "TWO_FACTOR_DISABLED",
  "RECOVERY_CODES_RENEWED",
  // Administration, projects and settings (step 3).
  "PASSWORD_RESET",
  "TWO_FACTOR_RESET",
  "TWO_FACTOR_POLICY",
  "USER_CREATED",
  "USER_CHANGED",
  "USER_BLOCKED",
  "USER_UNBLOCKED",
  "TEAM_CREATED",
  "TEAM_CHANGED",
  "TEAM_DELETED",
  "PROJECT_SHARES",
  "PROJECT_VISIBILITY",
  "PROJECT_OWNER",
  "PROJECT_ARCHIVED",
  "PROJECT_UNARCHIVED",
  "PROJECT_TRASHED",
  "PROJECT_RESTORED",
  "PROJECT_PURGED",
  "PROJECT_AI",
  "TEAMS_CHANNEL",
  "TASK_PURGED",
  "LABEL_DELETED",
  "AI_SETTINGS",
  "AI_KEY_SET",
  "AI_KEY_REMOVED",
  "SYSTEM_SETTINGS",
  "CONNECTION_CHECKED",
  "EXPORT_DOWNLOADED",
  // Interfaces and data protection (later steps of Phase 13).
  "API_TOKEN_CREATED",
  "API_TOKEN_REVOKED",
  "API_TOKEN_REFUSED",
  "CALENDAR_FEED_CREATED",
  "CALENDAR_FEED_DELETED",
  "WEBHOOK_SETTINGS",
  "WEBHOOK_CREATED",
  "WEBHOOK_CHANGED",
  "WEBHOOK_DELETED",
  "WEBHOOK_DISABLED",
  "IMPORTED",
  "DATA_EXPORTED",
  "USER_DELETED",
  // Signing in with a Microsoft account (Phase 17, F2).
  "MICROSOFT_LINKED",
  "MICROSOFT_UNLINKED",
  // Signing in with a passkey (Phase 23, I13).
  "PASSKEY_ADDED",
  "PASSKEY_DELETED",
] as const;
export type AuditEventKind = (typeof AUDIT_EVENT_KINDS)[number];

/** Why a sign-in failed; the details of LOGIN_FAILED. */
export const LOGIN_FAILURES = [
  /** No account has this address. The entry holds neither user nor address. */
  "UNKNOWN_ADDRESS",
  "PASSWORD",
  "CODE",
  /** Locked after too many failed sign-ins. */
  "LOCKED",
  /** Blocked by an admin. */
  "BLOCKED",
  /** Microsoft named no account of Hakerl (F2). The entry holds neither user nor address. */
  "MICROSOFT_NO_ACCOUNT",
  /** The account is connected to another Microsoft account (F2). */
  "MICROSOFT_OTHER_ACCOUNT",
  /** The device gave a wrong answer for a passkey that is known here (I13). */
  "PASSKEY",
  /** No account has this passkey. The entry holds no user. */
  "PASSKEY_UNKNOWN",
] as const;
export type LoginFailure = (typeof LOGIN_FAILURES)[number];

/** The ways into a session: the password, a Microsoft account (F2) or a passkey (I13). */
export const SIGN_IN_METHODS = ["PASSWORD", "MICROSOFT", "PASSKEY"] as const;
export type SignInMethod = (typeof SIGN_IN_METHODS)[number];

/** Entries of one page of the audit log. */
export const AUDIT_PAGE = 50;
/** Entries older than this go (I5). */
export const AUDIT_RETENTION_DAYS = 365;
/** The own sign-ins a user sees. */
export const SIGN_INS_SHOWN = 20;

/** A value of the details: ids, names of fields, roles and switches; nothing longer. */
export type AuditDetail = string | number | boolean | null | readonly string[];

/** One entry as an admin reads it. */
export interface AuditEntry {
  readonly id: string;
  readonly at: string;
  readonly kind: AuditEventKind;
  /** Who did it; null for the system, a command, or an account deleted since. */
  readonly actor: { readonly id: string; readonly name: string } | null;
  /** Whom it was about; null when nobody in particular, or an account deleted since. */
  readonly target: { readonly id: string; readonly name: string } | null;
  /** The project; its name only when the reader may read it, else null ("Privates Projekt"). */
  readonly project: { readonly id: string; readonly name: string | null } | null;
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly details: Readonly<Record<string, AuditDetail>>;
}

export interface AuditPage {
  readonly entries: readonly AuditEntry[];
  /** The id to continue behind, or null at the end. */
  readonly next: string | null;
}

/** One of the user's own sign-ins (Einstellungen → Sicherheit). */
export interface SignInEntry {
  readonly id: string;
  readonly at: string;
  readonly kind: Extract<AuditEventKind, "LOGIN_SUCCEEDED" | "LOGIN_FAILED" | "ACCOUNT_LOCKED">;
  /** For a failed one: why. */
  readonly reason: LoginFailure | null;
  /** How the first step went: with the password or with a Microsoft account (F2). */
  readonly method: SignInMethod;
  readonly ip: string | null;
  readonly userAgent: string | null;
}

/** The filters of the audit log. */
export const auditQuerySchema = z.strictObject({
  before: z.uuid().optional(),
  kind: z.enum(AUDIT_EVENT_KINDS).optional(),
  /** Entries where this user acted or was acted upon. */
  userId: z.uuid().optional(),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;
