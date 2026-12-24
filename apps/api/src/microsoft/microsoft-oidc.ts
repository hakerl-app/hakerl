import { createHash } from "node:crypto";

import type { MicrosoftCheck, MicrosoftCheckState } from "@hakerl/shared";
import { Inject, Injectable } from "@nestjs/common";
import * as oidc from "openid-client";

import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import type { MicrosoftConfig } from "./microsoft-settings.service.js";

/** What the start of a sign-in hands on: where to send the browser and what to check later. */
export interface MicrosoftStart {
  readonly url: string;
  readonly state: string;
  readonly nonce: string;
  readonly verifier: string;
}

/** The app in Entra ID, without the way back to Hakerl. */
type AppOfMicrosoft = Omit<MicrosoftConfig, "redirectUri">;

/** The checked claims of the ID token that Hakerl uses. */
export interface MicrosoftIdentity {
  /** The fixed id of the account in its directory ("oid"). */
  readonly oid: string;
  /** The addresses Microsoft names, in this order: "email", then "preferred_username". */
  readonly addresses: readonly string[];
}

/** The answer of Microsoft did not check out, or Microsoft refused. Details for the log. */
export class MicrosoftRefusedError extends Error {
  override readonly name = "MicrosoftRefusedError";
}

/** How long a discovered configuration is used before it is fetched again. */
const DISCOVERY_MS = 60 * 60 * 1000;
/** What the check asks a token for; every app gets one for it, without any permission. */
const CHECK_SCOPE = "https://graph.microsoft.com/.default";
/** Seconds to wait for an answer of Microsoft. */
const TIMEOUT_SECONDS = 10;

/**
 * OpenID Connect with Entra ID (F2): authorization code with PKCE against the v2.0 endpoints
 * of one directory, through `openid-client`. The library checks the answer: state, issuer of
 * the directory, audience, expiry and nonce of the ID token.
 */
@Injectable()
export class MicrosoftOidc {
  private readonly base: string;
  private cached: { key: string; at: number; config: oidc.Configuration } | null = null;

  constructor(@Inject(ENV) env: Env) {
    this.base = env.MICROSOFT_LOGIN_URL;
  }

  /** The issuer of a directory, e.g. https://login.microsoftonline.com/<id>/v2.0. */
  issuer(tenantId: string): string {
    return `${this.base}/${tenantId}/v2.0`;
  }

  private async configuration(settings: AppOfMicrosoft): Promise<oidc.Configuration> {
    const key = createHash("sha256")
      .update([settings.tenantId, settings.clientId, settings.clientSecret].join("\n"))
      .digest("base64url");
    const now = Date.now();
    if (this.cached?.key === key && now - this.cached.at < DISCOVERY_MS) return this.cached.config;
    const config = await this.discover(settings);
    this.cached = { key, at: now, config };
    return config;
  }

  private discover(settings: AppOfMicrosoft): Promise<oidc.Configuration> {
    const insecure = this.base.startsWith("http://");
    return oidc.discovery(
      new URL(this.issuer(settings.tenantId)),
      settings.clientId,
      settings.clientSecret,
      undefined,
      {
        execute: [
          (created: oidc.Configuration) => {
            created.timeout = TIMEOUT_SECONDS;
          },
          // Plain http only reaches the stand-in of the tests (MICROSOFT_LOGIN_URL, env.ts).
          // eslint-disable-next-line @typescript-eslint/no-deprecated -- for the tests only
          ...(insecure ? [oidc.allowInsecureRequests] : []),
        ],
      },
    );
  }

  /**
   * "Verbindung prüfen" (I12): reads the directory anew and asks for a token in the name of the
   * app itself. Nobody signs in, and the token is thrown away: whether Microsoft gives one is
   * the answer. The callback address can only be checked by a real sign-in.
   */
  async check(settings: AppOfMicrosoft): Promise<MicrosoftCheck> {
    try {
      const config = await this.discover(settings);
      await oidc.clientCredentialsGrant(config, { scope: CHECK_SCOPE });
      return { state: "OK", code: null };
    } catch (error) {
      return refusalOf(error);
    }
  }

  async start(settings: MicrosoftConfig): Promise<MicrosoftStart> {
    const config = await this.configuration(settings);
    const verifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: settings.redirectUri,
      response_type: "code",
      response_mode: "query",
      scope: "openid profile email",
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      state,
      nonce,
      prompt: "select_account",
    });
    return { url: url.href, state, nonce, verifier };
  }

  /**
   * Checks the answer at the callback and trades the code for an ID token.
   * @param query the query string of the callback, as it came
   */
  async finish(
    settings: MicrosoftConfig,
    query: URLSearchParams,
    expected: { readonly state: string; readonly nonce: string; readonly verifier: string },
  ): Promise<MicrosoftIdentity> {
    const config = await this.configuration(settings);
    // The redirect_uri that goes to the token endpoint is this address without its query: the
    // registered one, never the host of the request.
    const current = new URL(settings.redirectUri);
    for (const [name, value] of query) current.searchParams.append(name, value);
    let claims: oidc.IDToken | undefined;
    try {
      const tokens = await oidc.authorizationCodeGrant(config, current, {
        pkceCodeVerifier: expected.verifier,
        expectedState: expected.state,
        expectedNonce: expected.nonce,
        idTokenExpected: true,
      });
      claims = tokens.claims();
    } catch (error) {
      throw new MicrosoftRefusedError(describe(error));
    }
    if (!claims) throw new MicrosoftRefusedError("no ID token");
    if (claims["tid"] !== settings.tenantId) {
      throw new MicrosoftRefusedError("the ID token belongs to another directory");
    }
    const oid = claims["oid"];
    if (typeof oid !== "string" || oid === "") {
      throw new MicrosoftRefusedError("the ID token has no oid");
    }
    const addresses = [claims["email"], claims["preferred_username"]]
      .filter((value): value is string => typeof value === "string")
      .map((value) => value.trim().toLowerCase())
      .filter((value, index, all) => value.includes("@") && all.indexOf(value) === index);
    return { oid, addresses };
  }
}

/** What Microsoft says about the app, by the number of its error (AADSTS…). */
const REFUSALS: Readonly<Record<number, MicrosoftCheckState>> = {
  90002: "UNKNOWN_DIRECTORY",
  900023: "UNKNOWN_DIRECTORY",
  700016: "UNKNOWN_APP",
  700011: "UNKNOWN_APP",
  7000229: "UNKNOWN_APP",
  7000112: "APP_DISABLED",
  7000215: "SECRET_INVALID",
  7000222: "SECRET_EXPIRED",
};

/** The error of Microsoft as a state and its number; never the text, it quotes ids. */
function refusalOf(error: unknown): MicrosoftCheck {
  const cause = error instanceof Error ? error.cause : undefined;
  if (error instanceof oidc.ResponseBodyError) {
    const codes = error.cause["error_codes"];
    const code = Array.isArray(codes)
      ? codes.find((entry) => typeof entry === "number")
      : undefined;
    if (code === undefined) return { state: "REFUSED", code: error.error.slice(0, 60) };
    return { state: REFUSALS[code] ?? "REFUSED", code: `AADSTS${String(code)}` };
  }
  // A directory that does not exist has no description: Microsoft answers with 400.
  if (cause instanceof Response && (cause.status === 400 || cause.status === 404)) {
    return { state: "UNKNOWN_DIRECTORY", code: null };
  }
  return { state: "UNAVAILABLE", code: null };
}

/** A line for the log: the error code of Microsoft or of the library, never a token. */
function describe(error: unknown): string {
  if (error instanceof oidc.AuthorizationResponseError) {
    return `Microsoft refused: ${error.error}`;
  }
  if (error instanceof oidc.ResponseBodyError) {
    return `the token endpoint refused: ${error.error}`;
  }
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? `${code}: ${error.message}` : error.message;
  }
  return "unknown error";
}
