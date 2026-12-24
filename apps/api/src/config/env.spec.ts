import { describe, expect, it } from "vitest";
import { EnvValidationError, loadEnv } from "./env.js";

describe("loadEnv", () => {
  it("applies defaults", () => {
    const env = loadEnv({ DATABASE_URL: "postgresql://u:p@db:5432/hakerl" });
    expect(env).toEqual({
      NODE_ENV: "development",
      PORT: 3000,
      DATABASE_URL: "postgresql://u:p@db:5432/hakerl",
      DATABASE_POOL_MAX: 10,
      LOGIN_RATE_LIMIT: 10,
      ATTACHMENTS_DIR: "data/attachments",
      ATTACHMENT_MAX_MB: 25,
      TRUST_PROXY_HOPS: 1,
      PUBLIC_MODE: false,
      AI_STUB: "0",
      DELIVERY_STUB: "0",
      MICROSOFT_LOGIN_URL: "https://login.microsoftonline.com",
    });
  });

  it("takes the address of the Microsoft sign-in only with https, except in the tests", () => {
    const base = { DATABASE_URL: "postgresql://u:p@db:5432/hakerl" };
    expect(
      loadEnv({ ...base, MICROSOFT_LOGIN_URL: "https://login.microsoftonline.us/" })
        .MICROSOFT_LOGIN_URL,
    ).toBe("https://login.microsoftonline.us");
    expect(() => loadEnv({ ...base, MICROSOFT_LOGIN_URL: "http://127.0.0.1:9999" })).toThrow(
      "MICROSOFT_LOGIN_URL: must be an https:// address",
    );
    expect(
      loadEnv({ ...base, NODE_ENV: "test", MICROSOFT_LOGIN_URL: "http://127.0.0.1:9999" })
        .MICROSOFT_LOGIN_URL,
    ).toBe("http://127.0.0.1:9999");
    expect(() => loadEnv({ ...base, MICROSOFT_LOGIN_URL: "ftp://example.com" })).toThrow(
      EnvValidationError,
    );
  });

  it("coerces PORT from a string", () => {
    expect(loadEnv({ DATABASE_URL: "postgres://u:p@db/hakerl", PORT: "8080" }).PORT).toBe(8080);
  });

  it("reports every problem in one readable error", () => {
    expect(() => loadEnv({ PORT: "abc", NODE_ENV: "staging" })).toThrow(EnvValidationError);
    try {
      loadEnv({ PORT: "abc", NODE_ENV: "staging" });
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain("Invalid environment configuration:");
      expect(message).toContain("- PORT:");
      expect(message).toContain("- NODE_ENV:");
      expect(message).toContain("- DATABASE_URL:");
    }
  });

  it("takes APP_SECRET only with at least 32 characters; empty counts as not set", () => {
    const base = { DATABASE_URL: "postgres://u:p@db/hakerl" };
    expect(loadEnv(base).APP_SECRET).toBeUndefined();
    expect(loadEnv({ ...base, APP_SECRET: "" }).APP_SECRET).toBeUndefined();
    expect(loadEnv({ ...base, APP_SECRET: "x".repeat(32) }).APP_SECRET).toBe("x".repeat(32));
    expect(() => loadEnv({ ...base, APP_SECRET: "zu-kurz" })).toThrow(/APP_SECRET.*32/);
  });

  it("allows the stand-in for the AI everywhere but in production", () => {
    const base = { DATABASE_URL: "postgres://u:p@db/hakerl" };
    expect(loadEnv({ ...base, AI_STUB: "1" }).AI_STUB).toBe("1");
    expect(loadEnv({ ...base, AI_STUB: "1", NODE_ENV: "test" }).AI_STUB).toBe("1");
    expect(() => loadEnv({ ...base, AI_STUB: "1", NODE_ENV: "production" })).toThrow(/AI_STUB/);
    expect(loadEnv({ ...base, NODE_ENV: "production" }).AI_STUB).toBe("0");
    expect(() => loadEnv({ ...base, AI_STUB: "ja" })).toThrow(/AI_STUB/);
  });

  it("allows the stand-ins for e-mail, push and Teams everywhere but in production", () => {
    const base = { DATABASE_URL: "postgres://u:p@db/hakerl" };
    expect(loadEnv(base).DELIVERY_STUB).toBe("0");
    expect(loadEnv({ ...base, DELIVERY_STUB: "1", NODE_ENV: "test" }).DELIVERY_STUB).toBe("1");
    expect(() => loadEnv({ ...base, DELIVERY_STUB: "1", NODE_ENV: "production" })).toThrow(
      /DELIVERY_STUB/,
    );
    expect(() => loadEnv({ ...base, DELIVERY_STUB: "ja" })).toThrow(/DELIVERY_STUB/);
  });

  it("rejects a non-postgres DATABASE_URL", () => {
    expect(() => loadEnv({ DATABASE_URL: "mysql://u:p@db/hakerl" })).toThrow(/DATABASE_URL/);
  });
});
