import { z } from "zod";

import { MAX_PASSWORD_LENGTH } from "./auth.js";

// Two-factor sign-in (I4, spec 4.8): a code of an authenticator app (TOTP) on top of
// the password, with recovery codes for the day the phone is gone. An admin can make it
// mandatory for everybody; in public mode (PUBLIC_MODE=true) it always is.

/** Recovery codes a user gets at once. Each works one time. */
export const RECOVERY_CODE_COUNT = 10;
/** Minutes between the right password and the second factor before the sign-in starts anew. */
export const LOGIN_TICKET_MINUTES = 10;

/** The answer of POST /api/auth/login when the password was right and a second step follows. */
export interface LoginNextStep {
  readonly next: "SECOND_FACTOR";
}

/** Where a user stands with the second factor. */
export interface TwoFactorStatus {
  /** The user signs in with a second factor. */
  readonly enabled: boolean;
  /** Everybody has to: by decision of an admin, or because the installation is public. */
  readonly required: boolean;
  /** False while APP_SECRET is not set on the server: then no secret can be stored. */
  readonly available: boolean;
  /** Recovery codes that have not been used yet. */
  readonly recoveryCodesLeft: number;
}

/** What the user enters into the authenticator app. */
export interface TwoFactorSetup {
  /** The secret as text (base32), for typing it in. */
  readonly secret: string;
  /** The same as an otpauth:// address, for the QR code. */
  readonly uri: string;
}

/** Recovery codes, shown once. */
export interface RecoveryCodes {
  readonly recoveryCodes: readonly string[];
}

/** The rule of the installation. */
export interface TwoFactorPolicy {
  /** What counts: true when the admin requires it or the installation is public. */
  readonly required: boolean;
  /** The switch of the admin. */
  readonly requiredBySetting: boolean;
  /** PUBLIC_MODE=true on the server: the second factor is mandatory whatever the switch says. */
  readonly publicMode: boolean;
}

/** A code of the app (six digits) or a recovery code, as people type them. */
const codeSchema = z.string().trim().min(6).max(20);
const passwordInput = z.string().min(1).max(MAX_PASSWORD_LENGTH);

/** Body of POST /api/auth/login/second-factor. */
export const secondFactorSchema = z.strictObject({ code: codeSchema });
export type SecondFactorInput = z.infer<typeof secondFactorSchema>;

/**
 * Body of POST /api/auth/two-factor/setup. The password is needed to replace a second factor
 * that is in use; for the first one the session is enough.
 */
export const twoFactorSetupSchema = z.strictObject({ password: passwordInput.optional() });
export type TwoFactorSetupInput = z.infer<typeof twoFactorSetupSchema>;

/** Body of POST /api/auth/two-factor/enable: the first code of the new secret. */
export const twoFactorEnableSchema = z.strictObject({ code: codeSchema });
export type TwoFactorEnableInput = z.infer<typeof twoFactorEnableSchema>;

/** Body of POST /api/auth/two-factor/disable. */
export const twoFactorDisableSchema = z.strictObject({ password: passwordInput, code: codeSchema });
export type TwoFactorDisableInput = z.infer<typeof twoFactorDisableSchema>;

/** Body of POST /api/auth/two-factor/recovery-codes. */
export const recoveryCodesSchema = z.strictObject({ password: passwordInput });
export type RecoveryCodesInput = z.infer<typeof recoveryCodesSchema>;

/** Body of PUT /api/auth/policy (admins). */
export const twoFactorPolicySchema = z.strictObject({ twoFactorRequired: z.boolean() });
export type TwoFactorPolicyInput = z.infer<typeof twoFactorPolicySchema>;
