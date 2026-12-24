import { z } from "zod";

import { emailSchema, SYSTEM_ROLES, type SystemRole } from "./auth.js";
import { type Language, LANGUAGES } from "./language.js";
import { themePreferenceSchema } from "./theme.js";

const nameSchema = z.string().trim().min(1).max(120);
const initialsSchema = z.string().trim().min(1).max(4);

/** True for IANA time zone names that this runtime knows, e.g. "Europe/Vienna". */
export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** A user as admins see it in the user administration (I1). */
export interface AdminUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly initials: string;
  readonly role: SystemRole;
  /** Blocked by an admin ("gesperrt"). */
  readonly disabled: boolean;
  /** Still has a temporary password. */
  readonly mustChangePassword: boolean;
  /** Set while the account is locked after failed sign-ins. */
  readonly lockedUntil: string | null;
  /** Signs in with a second factor (I4). */
  readonly twoFactor: boolean;
  /** Connected to a Microsoft account (F2). */
  readonly microsoft: boolean;
  readonly createdAt: string;
}

/**
 * How the mail with a temporary password went: handed to the mail server, not accepted by it,
 * or not tried, as no mail server is set up.
 */
export type AccessMailOutcome = "sent" | "failed" | "off";

/** Answer when an admin creates a user or resets a password: the password is shown once. */
export interface UserWithTemporaryPassword {
  readonly user: AdminUser;
  readonly temporaryPassword: string;
  readonly mail: AccessMailOutcome;
}

/** Body of POST /api/users. */
export const createUserRequestSchema = z.strictObject({
  email: emailSchema,
  name: nameSchema,
  initials: initialsSchema.optional(),
  role: z.enum(SYSTEM_ROLES).default("MEMBER"),
  /** The language of the account (J8); without it, that of the admin. */
  language: z.enum(LANGUAGES).optional(),
});
export type CreateUserRequest = z.infer<typeof createUserRequestSchema>;

/** Body of PATCH /api/users/:id. Only the given fields change. */
export const updateUserRequestSchema = z.strictObject({
  name: nameSchema.optional(),
  initials: initialsSchema.optional(),
  role: z.enum(SYSTEM_ROLES).optional(),
  disabled: z.boolean().optional(),
});
export type UpdateUserRequest = z.infer<typeof updateUserRequestSchema>;

/**
 * Body of POST /api/users/:id/delete (I6): the name of the account, typed by the admin as a
 * confirmation that this is the account to delete for good.
 */
export const deleteUserRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
});
export type DeleteUserRequest = z.infer<typeof deleteUserRequestSchema>;

/**
 * A project that stops the deletion of its owner's account (I6): others can see it, so it
 * needs a new owner first. Sent as `projects` with the error USER_HAS_SHARED_PROJECTS.
 */
export interface SharedProjectRef {
  readonly id: string;
  readonly name: string;
}

/** Body of PATCH /api/profile: what every user may change about themselves (J5). */
/**
 * The voice of the AI in the user's own plan of the day (K17, spec 4.9): factual (the
 * default), a strict sergeant, a cynical tech lead, a zen master.
 */
export const AI_TONES = ["FACTUAL", "SERGEANT", "CYNIC", "ZEN"] as const;
export type AiTone = (typeof AI_TONES)[number];

export const updateProfileRequestSchema = z.strictObject({
  name: nameSchema.optional(),
  initials: initialsSchema.optional(),
  timezone: z.string().refine(isTimeZone, { error: "unknown time zone" }).optional(),
  language: z.enum(LANGUAGES).optional(),
  theme: themePreferenceSchema.optional(),
  /** "Bewegung und Effekte" (J6): everything beyond the motion of V50. */
  effectsEnabled: z.boolean().optional(),
  /** "Töne" (J6). */
  soundsEnabled: z.boolean().optional(),
  /** "Feierabend-Hinweis" (B13). */
  afterHoursGuard: z.boolean().optional(),
  /** "Kürzel mit einer Taste" (W5). */
  singleKeyShortcuts: z.boolean().optional(),
  aiTone: z.enum(AI_TONES).optional(),
});
export type UpdateProfileRequest = z.infer<typeof updateProfileRequestSchema>;

/**
 * The name of an account that was deleted (I6), where the server writes a name into a file or
 * a request to the AI: in the export (F1) and in the text of tasks for the AI. The interface
 * says it in the user's language.
 */
export const DELETED_ACCOUNT_NAME = "Gelöschtes Konto";
/** The same per language of the reader (J8). */
export const DELETED_ACCOUNT_NAMES: Readonly<Record<Language, string>> = {
  de: DELETED_ACCOUNT_NAME,
  en: "Deleted account",
};
