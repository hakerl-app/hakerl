import { z } from "zod";

import { MAX_PASSWORD_LENGTH } from "./auth.js";

// Signing in with a passkey (I13, spec 4.8): fingerprint, face or a security key.

/** How many passkeys one person may have. */
export const PASSKEY_LIMIT = 10;
export const PASSKEY_NAME_MAX = 60;
/** How long a request to the device stays open. */
export const PASSKEY_CHALLENGE_MINUTES = 5;

export interface PasskeyInfo {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}

/** GET /api/auth/passkeys. */
export interface PasskeysInfo {
  readonly passkeys: readonly PasskeyInfo[];
  /**
   * The address passkeys are made for, e.g. "https://hakerl.example.at"; null while the app
   * has no address with https, as no browser makes one then.
   */
  readonly origin: string | null;
}

const passwordInput = z.string().min(1).max(MAX_PASSWORD_LENGTH);
const encoded = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+$/);

/** Body of POST /api/auth/passkeys/options. */
export const passkeyOptionsSchema = z.strictObject({ password: passwordInput });
export type PasskeyOptionsRequest = z.infer<typeof passkeyOptionsSchema>;

/** What the browser gives back for a new passkey (RegistrationResponseJSON). */
const registrationSchema = z.object({
  id: encoded(1400),
  rawId: encoded(1400),
  type: z.literal("public-key"),
  authenticatorAttachment: z.string().max(40).optional(),
  clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
  response: z.object({
    clientDataJSON: encoded(4000),
    attestationObject: encoded(20_000),
    transports: z.array(z.string().max(40)).max(10).optional(),
  }),
});

/** Body of POST /api/auth/passkeys. */
export const createPasskeySchema = z.strictObject({
  name: z.string().trim().min(1).max(PASSKEY_NAME_MAX),
  credential: registrationSchema,
});
export type CreatePasskeyRequest = z.infer<typeof createPasskeySchema>;

/** Body of POST /api/auth/passkeys/:id/delete. */
export const deletePasskeySchema = z.strictObject({ password: passwordInput });
export type DeletePasskeyRequest = z.infer<typeof deletePasskeySchema>;

/** Body of POST /api/auth/passkeys/login: AuthenticationResponseJSON of the browser. */
export const passkeyLoginSchema = z.strictObject({
  credential: z.object({
    id: encoded(1400),
    rawId: encoded(1400),
    type: z.literal("public-key"),
    authenticatorAttachment: z.string().max(40).optional(),
    clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
    response: z.object({
      clientDataJSON: encoded(4000),
      authenticatorData: encoded(4000),
      signature: encoded(4000),
      userHandle: encoded(200).optional(),
    }),
  }),
});
export type PasskeyLoginRequest = z.infer<typeof passkeyLoginSchema>;
