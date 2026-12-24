import { z } from "zod";

import type { Language } from "./language.js";
import type { AiTone } from "./users.js";

/** Password rule from spec 4.8: at least 12 characters. */
export const MIN_PASSWORD_LENGTH = 12;
/** Upper bound so that hashing cannot be abused with huge inputs. */
export const MAX_PASSWORD_LENGTH = 200;

export const passwordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, { error: `must have at least ${MIN_PASSWORD_LENGTH} characters` })
  .max(MAX_PASSWORD_LENGTH, { error: `must have at most ${MAX_PASSWORD_LENGTH} characters` });

/** E-mail addresses are the login names. They are compared in lower case. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: "must be an e-mail address" }).max(254));

export const SYSTEM_ROLES = ["ADMIN", "MEMBER"] as const;
export type SystemRole = (typeof SYSTEM_ROLES)[number];

/** After this many failed sign-ins in a row the account is locked (spec 4.8). */
export const MAX_FAILED_LOGINS = 5;
export const LOGIN_LOCK_MINUTES = 15;
/** Sessions expire after this many days without use. */
export const SESSION_IDLE_DAYS = 30;

/** Body of POST /api/auth/login. */
export const loginSchema = z.object({
  email: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** Body of POST /api/auth/password. */
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(MAX_PASSWORD_LENGTH),
  newPassword: passwordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** The signed-in user as the API reports it. Never contains the password hash. */
export interface CurrentUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly initials: string;
  readonly role: SystemRole;
  /** True after an admin reset: only the password change is allowed until it is done. */
  readonly mustChangePassword: boolean;
  readonly timezone: string;
  /** The language of the interface, the mails and the push messages (J8). */
  readonly language: Language;
  readonly theme: {
    readonly template: string;
    readonly mode: string;
    readonly background: string;
    readonly blur: string;
  };
  /** "Bewegung und Effekte" and "Töne" (J6); the device can still ask for less motion. */
  readonly effectsEnabled: boolean;
  readonly soundsEnabled: boolean;
  /** "Feierabend-Hinweis" (B13). */
  readonly afterHoursGuard: boolean;
  /** "Kürzel mit einer Taste" (W5, WCAG 2.1.4): "N" and "/" in the whole app. */
  readonly singleKeyShortcuts: boolean;
  /** The voice of the AI in the own plan of the day (K17). */
  readonly aiTone: AiTone;
}

/** One signed-in browser of the current user. */
export interface SessionInfo {
  readonly id: string;
  readonly createdAt: string;
  readonly lastUsedAt: string;
  readonly ip: string | null;
  readonly userAgent: string | null;
  /** True for the session that made the request. */
  readonly current: boolean;
}

/** Machine-readable error codes in API error bodies ({ statusCode, code, message }). */
export const API_ERROR_CODES = [
  "UNAUTHENTICATED",
  "INVALID_CREDENTIALS",
  "ACCOUNT_LOCKED",
  "ACCOUNT_DISABLED",
  "PASSWORD_CHANGE_REQUIRED",
  "WRONG_PASSWORD",
  "PASSWORD_UNCHANGED",
  "FORBIDDEN",
  "CSRF_REJECTED",
  "NOT_FOUND",
  "EMAIL_TAKEN",
  "OWN_ACCOUNT",
  "LAST_ADMIN",
  "NAME_TAKEN",
  "INVALID_INPUT",
  "UNKNOWN_USER",
  "UNKNOWN_TEAM",
  "UNKNOWN_CUSTOMER",
  "CUSTOMER_ARCHIVED",
  "OWNER_ACTIVE",
  "UNKNOWN_COLUMN",
  "ASSIGNEE_WITHOUT_ACCESS",
  "UNKNOWN_LABEL",
  "FILE_TOO_LARGE",
  "FILE_TYPE_NOT_ALLOWED",
  "FILE_EMPTY",
  "MENTION_WITHOUT_ACCESS",
  "TASK_NOT_DONE",
  "REMINDER_IN_PAST",
  "TOO_MANY_REMINDERS",
  "RECURRENCE_NEEDS_DUE",
  "START_AFTER_DUE",
  "MILESTONE_HAS_NO_START",
  "RELATION_INVALID",
  "RELATION_EXISTS",
  "DEPENDENCY_CYCLE",
  "TOO_MANY_RELATIONS",
  "TOO_MANY_WATCHERS",
  "TOO_MANY_TIME_ENTRIES",
  "TIME_ENTRY_DAY",
  "TOO_MANY_FIELDS",
  "TOO_MANY_BUTTONS",
  "BUTTON_ORDER",
  "TOO_MANY_RULES",
  "RULE_LOOP",
  "FORM_DONE_COLUMN",
  "TOO_MANY_REQUESTS",
  "FIELD_NAME_TAKEN",
  "FIELD_ORDER",
  "UNKNOWN_OPTION",
  "UNKNOWN_FIELD",
  "INVALID_FIELD_VALUE",
  "NEEDS_HOME_PROJECT",
  "TOO_MANY_PROJECTS",
  "ALREADY_IN_PROJECT",
  "CANNOT_PLACE_HERE",
  "PROJECT_PARENT_INVALID",
  "INBOX_FIXED",
  "MY_DAY_FULL",
  "TOO_MANY_FOLDERS",
  "TOO_MANY_FILTERS",
  "TOO_MANY_FAVORITES",
  "TOO_MANY_TEMPLATES",
  "TEMPLATE_TOO_LARGE",
  "TOO_MANY_TOKENS",
  "TOKEN_NOT_ALLOWED",
  "TOKEN_READ_ONLY",
  "TOKEN_NEEDS_HTTPS",
  "API_RATE_LIMITED",
  // Updates from the app (I10).
  "UPDATE_NOT_SET_UP",
  "UPDATE_NOT_AVAILABLE",
  "UPDATE_RUNNING",
  "TOO_MANY_COLUMNS",
  "NOT_A_BOARD",
  "LAST_COLUMN",
  "LAST_OPEN_COLUMN",
  "LIMIT_ON_DONE_COLUMN",
  "NOT_A_COVER_IMAGE",
  "COVER_UNREADABLE",
  "COVER_TOO_LARGE",
  "COVER_CHANGED",
  "COLUMN_NOT_EMPTY",
  "PROJECT_ARCHIVED",
  // Notes (C19).
  "NOTE_CHANGED",
  "TOO_MANY_NOTES",
  "TOO_MANY_LINKS",
  // Approvals (D13).
  "APPROVAL_PERSON",
  "APPROVAL_OPEN",
  "APPROVAL_CLOSED",
  "PROJECT_TOO_LARGE",
  "TASK_MOVED",
  "SERIES_MOVED_ON",
  "UNDO_TOO_LATE",
  "AI_SECRET_MISSING",
  "AI_KEY_UNREADABLE",
  "AI_PRICE_MISSING",
  "AI_OFF",
  "AI_PROJECT_OFF",
  "AI_IMAGES_OFF",
  "AI_WEB_OFF",
  "AI_WEB_REJECTED",
  "MERGE_SAME",
  "MERGE_DONE",
  "MERGE_RECURRING",
  "MERGE_CUSTOMERS",
  "HANDOVER_DEPUTY",
  "HANDOVER_NOTHING",
  "AI_BUDGET_REACHED",
  "AI_DAILY_LIMIT",
  "AI_RATE_LIMITED",
  "AI_KEY_INVALID",
  "AI_MODEL_REJECTED",
  "AI_UNAVAILABLE",
  "AI_TIMEOUT",
  "AI_INVALID_ANSWER",
  "AI_REFUSED",
  "AI_NOTHING_TO_PLAN",
  // "Verbindung prüfen" (I12).
  "AI_KEY_MISSING",
  "CHECK_RATE_LIMITED",
  "EXPORT_TOO_LARGE",
  "INVALID_CODE",
  "LOGIN_EXPIRED",
  "TWO_FACTOR_SETUP_REQUIRED",
  "TWO_FACTOR_REQUIRED",
  "TWO_FACTOR_NOT_SET_UP",
  "SECRET_MISSING",
  "DESCRIPTION_TOO_LONG",
  "NOTIFICATION_CHANNEL_UNAVAILABLE",
  "MAIL_SECRET_MISSING",
  "MAIL_PASSWORD_UNREADABLE",
  "MAIL_NOT_SET_UP",
  "MAIL_TEST_FAILED",
  "MAIL_TEST_RATE_LIMITED",
  "PUSH_SECRET_MISSING",
  "PUSH_KEY_UNREADABLE",
  "PUSH_NOT_SET_UP",
  "TEAMS_SECRET_MISSING",
  "WEBHOOKS_OFF",
  "WEBHOOK_SECRET_MISSING",
  "WEBHOOK_ADDRESS_REFUSED",
  "TOO_MANY_WEBHOOKS",
  "WEBHOOK_TEST_RATE_LIMITED",
  "IMPORT_REFUSED",
  "TEAMS_NOT_SET_UP",
  "TEAMS_TEST_FAILED",
  "TEAMS_TEST_RATE_LIMITED",
  "MAIL_PASSWORD_REQUIRED",
  "USER_NOT_BLOCKED",
  "NAME_MISMATCH",
  "USER_HAS_SHARED_PROJECTS",
  // Signing in with a Microsoft account (F2).
  "MICROSOFT_SECRET_MISSING",
  "MICROSOFT_NEEDS_PUBLIC_URL",
  "MICROSOFT_SECRET_REQUIRED",
  "MICROSOFT_NOT_SET_UP",
  "MICROSOFT_SECRET_UNREADABLE",
  // Tasks by e-mail (F6).
  "MAIL_INBOX_SECRET_MISSING",
  "MAIL_INBOX_PASSWORD_REQUIRED",
  "MAIL_INBOX_NOT_SET_UP",
  "MAIL_INBOX_TEST_FAILED",
  "MAIL_INBOX_TEST_RATE_LIMITED",
  // Calendars of other programs (F8).
  "CALENDAR_SECRET_MISSING",
  "CALENDAR_NOT_READ",
  "TOO_MANY_CALENDARS",
  // A task a device had already sent (H2), and which the user cannot read any more.
  "ALREADY_CREATED",
  // Signing in with a passkey (I13).
  "PASSKEY_NEEDS_HTTPS",
  "PASSKEY_EXPIRED",
  "PASSKEY_REFUSED",
  "TOO_MANY_PASSKEYS",
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** Header that every state-changing request must carry (CSRF protection). */
export const CSRF_HEADER = "x-hakerl-request";
