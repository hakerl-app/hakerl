import { z } from "zod";

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.url({
    protocol: /^postgres(ql)?$/,
    error: "must be a postgresql:// connection URL",
  }),
  // Upper limit of pooled database connections of this process.
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  // Sign-in attempts per minute and client address (rate limit on top of the account lock).
  LOGIN_RATE_LIMIT: z.coerce.number().int().min(1).max(10_000).default(10),
  // Folder for the files attached to tasks (A10). In Docker Compose this is a volume.
  ATTACHMENTS_DIR: z.string().min(1).default("data/attachments"),
  // Largest file a task may carry, in MB. nginx (CLIENT_MAX_BODY_SIZE) must allow as much.
  ATTACHMENT_MAX_MB: z.coerce.number().int().min(1).max(1024).default(25),
  // Folder shared with the update service of the host (I10, scripts/setup-updater.sh). Set by
  // docker-compose.yml; without it the app only shows its version.
  UPDATE_DIR: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
  // Number of reverse proxies in front of the API (nginx in the web container = 1).
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  // Secret of this installation. The key that encrypts stored secrets (the API key of the AI,
  // K6) is derived from it. Without it no such secret can be stored; an empty value counts as
  // not set. Changing it makes stored secrets unreadable: they have to be entered again.
  APP_SECRET: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z
      .string()
      .min(32, "must be at least 32 characters, e.g. from: openssl rand -hex 32")
      .optional(),
  ),
  // "true" when the app can be reached from the internet (spec 4.8): the two-factor
  // sign-in is mandatory for everybody, cookies are only valid over HTTPS and the limit of
  // sign-in attempts is stricter. Needs APP_SECRET.
  PUBLIC_MODE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  // "1" answers AI calls with a stand-in instead of calling Anthropic: for the browser
  // tests and for trying the interface without a key that costs money. Never in production.
  AI_STUB: z.enum(["0", "1"]).default("0"),
  // "1" hands e-mails, push messages and Teams messages to stand-ins that send nothing and only
  // write a line to the log: for the browser tests and for trying the interface. Never in
  // production.
  DELIVERY_STUB: z.enum(["0", "1"]).default("0"),
  // Where the sign-in with a Microsoft account goes (F2): the public cloud of Microsoft by
  // default; another address for a national cloud, e.g. https://login.microsoftonline.us.
  // http only for the tests (NODE_ENV=test).
  MICROSOFT_LOGIN_URL: z
    .url({ protocol: /^https?$/, error: "must be an https:// address" })
    .default("https://login.microsoftonline.com")
    .transform((value) => value.replace(/\/+$/, "")),
});

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(issues: readonly string[]) {
    super(
      `Invalid environment configuration:\n${issues.map((issue) => `  - ${issue}`).join("\n")}`,
    );
    this.name = "EnvValidationError";
  }
}

/** Parses and validates the process environment. Throws a readable error listing every problem. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
    );
  }
  if (result.data.PUBLIC_MODE && !result.data.APP_SECRET) {
    // Without it no second factor can be stored, and nobody could sign in.
    throw new EnvValidationError([
      "APP_SECRET: must be set when PUBLIC_MODE is true (e.g. from: openssl rand -hex 32)",
    ]);
  }
  if (result.data.NODE_ENV === "production" && result.data.AI_STUB === "1") {
    // A stand-in that invents answers must never serve real users.
    throw new EnvValidationError(["AI_STUB: the stand-in for the AI is not allowed in production"]);
  }
  if (result.data.NODE_ENV === "production" && result.data.DELIVERY_STUB === "1") {
    // Mails and messages that silently go nowhere must never serve real users.
    throw new EnvValidationError([
      "DELIVERY_STUB: the stand-ins for e-mail, push and Teams are not allowed in production",
    ]);
  }
  if (result.data.NODE_ENV !== "test" && !result.data.MICROSOFT_LOGIN_URL.startsWith("https://")) {
    // The client secret and the answers of Microsoft go only over TLS.
    throw new EnvValidationError(["MICROSOFT_LOGIN_URL: must be an https:// address"]);
  }
  return result.data;
}
