import { z } from "zod";

/**
 * Signing in with a Microsoft account (F2, spec 4.21): OpenID Connect against one
 * directory of Entra ID. Only accounts that exist in Hakerl can sign in this way; the sign-in
 * with a password stays.
 */

/** A directory (tenant) or application id of Entra ID: a GUID, stored in lower case. */
const guid = z
  .string()
  .trim()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase());

/** The longest client secret Hakerl stores; the ones of Entra ID have 40 characters. */
export const MICROSOFT_SECRET_MAX = 500;

/** PUT /api/system/microsoft. Without `clientSecret` the stored one stays. */
export const updateMicrosoftLoginSchema = z.strictObject({
  enabled: z.boolean(),
  tenantId: guid,
  clientId: guid,
  clientSecret: z.string().trim().min(1).max(MICROSOFT_SECRET_MAX).optional(),
});
export type UpdateMicrosoftLoginRequest = z.infer<typeof updateMicrosoftLoginSchema>;

/** GET /api/system/microsoft: the settings as an admin sees them, never the secret. */
export interface MicrosoftLoginInfo {
  readonly enabled: boolean;
  /** The directory id; null until it is set up. */
  readonly tenantId: string | null;
  readonly clientId: string | null;
  readonly hasSecret: boolean;
  /** The last four characters of the client secret, to recognise it. */
  readonly secretHint: string | null;
  /**
   * The address Microsoft sends people back to; it has to be registered with the app in Entra
   * ID. Null until the address of the app is set (Einstellungen → System).
   */
  readonly redirectUri: string | null;
}

/** GET /api/auth/options, without signing in: which ways to sign in the login page offers. */
export interface AuthOptions {
  readonly microsoft: boolean;
  /** The address passkeys work on (I13); null while they cannot be used. */
  readonly passkeyOrigin: string | null;
}

/** GET /api/auth/microsoft: whether the own account is connected to a Microsoft account. */
export interface MicrosoftLink {
  /** The address of the Microsoft account, as Microsoft named it; null when not connected. */
  readonly name: string | null;
  readonly linkedAt: string | null;
}

/**
 * Why a sign-in with Microsoft did not open a session. The callback sends people back to the
 * login page with one of these in `?microsoft=`; the details stay in the log of the server.
 */
export const MICROSOFT_LOGIN_ERRORS = [
  /** The sign-in with Microsoft is switched off or not set up. */
  "MICROSOFT_DISABLED",
  /** Microsoft refused, the answer did not check out, or the sign-in was cancelled. */
  "MICROSOFT_FAILED",
  /** The start was too long ago, or happened in another browser. */
  "LOGIN_EXPIRED",
  /** No account in Hakerl has this address. */
  "MICROSOFT_NO_ACCOUNT",
  /** The account in Hakerl is connected to another Microsoft account. */
  "MICROSOFT_OTHER_ACCOUNT",
  "ACCOUNT_DISABLED",
  "ACCOUNT_LOCKED",
] as const;
export type MicrosoftLoginError = (typeof MICROSOFT_LOGIN_ERRORS)[number];

/**
 * How the check of the sign-in with Microsoft ended (I12). Nobody signs in for it: Hakerl reads
 * the directory and asks for a token in the name of the app itself.
 * - OK: directory, app and client secret belong together
 * - UNKNOWN_DIRECTORY: Microsoft does not know the directory id
 * - UNKNOWN_APP: the app is not in this directory
 * - APP_DISABLED: the app is switched off in Entra ID
 * - SECRET_INVALID, SECRET_EXPIRED: the client secret is wrong or has run out
 * - REFUSED: Microsoft refused for another reason; `code` names it
 * - UNAVAILABLE: Microsoft cannot be reached
 */
export const MICROSOFT_CHECK_STATES = [
  "OK",
  "UNKNOWN_DIRECTORY",
  "UNKNOWN_APP",
  "APP_DISABLED",
  "SECRET_INVALID",
  "SECRET_EXPIRED",
  "REFUSED",
  "UNAVAILABLE",
] as const;
export type MicrosoftCheckState = (typeof MICROSOFT_CHECK_STATES)[number];

/** POST /api/system/microsoft/check. */
export interface MicrosoftCheck {
  readonly state: MicrosoftCheckState;
  /** The error of Microsoft, e.g. "AADSTS7000215"; null when there is none. */
  readonly code: string | null;
}
