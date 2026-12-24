import { z } from "zod";

/**
 * Personal access tokens (F5): a script acts as its user, with "nur lesen" or "lesen und
 * schreiben", for at most a year. The secret is shown once; the server keeps its hash.
 */
export const API_TOKEN_PREFIX = "hakerl_pat_";
/** The whole token: the prefix and 43 characters of base64url (256 bits). */
export const API_TOKEN_PATTERN = /^hakerl_pat_[A-Za-z0-9_-]{43}$/;
export const API_TOKENS_PER_USER = 10;
export const API_TOKEN_DAYS_DEFAULT = 90;
export const API_TOKEN_DAYS_MAX = 365;
/** Requests one token may make within a minute. */
export const API_TOKEN_REQUESTS_PER_MINUTE = 120;

/** POST /api/auth/tokens: a new token; password (and the code of a second factor) again. */
export const createApiTokenSchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
  readOnly: z.boolean(),
  days: z.number().int().min(1).max(API_TOKEN_DAYS_MAX).default(API_TOKEN_DAYS_DEFAULT),
  password: z.string().min(1).max(500),
  /** Needed when the user has a second factor: a code of the app or a recovery code. */
  code: z.string().trim().min(1).max(64).optional(),
});
export type CreateApiTokenRequest = z.input<typeof createApiTokenSchema>;

/** A token as its owner sees it: never the secret. */
export interface ApiTokenInfo {
  readonly id: string;
  readonly name: string;
  /** The last four characters, to tell tokens apart. */
  readonly hint: string;
  readonly readOnly: boolean;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
  readonly expiresAt: string;
}

/** The answer to a new token: the secret, this one time, and the token as listed. */
export interface CreatedApiToken {
  readonly token: string;
  readonly info: ApiTokenInfo;
}
