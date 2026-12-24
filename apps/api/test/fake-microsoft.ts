// A stand-in for the sign-in of Microsoft (Entra ID, v2.0 endpoints) on 127.0.0.1, for the
// tests of F2. It speaks the parts of OpenID Connect that Hakerl uses: discovery, the
// authorization endpoint (it signs in `account` without asking), the token endpoint with
// client secret and PKCE, and ID tokens signed with its own key. No test calls Microsoft.
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";

/** The Microsoft account that signs in next. */
export interface FakeAccount {
  readonly oid: string;
  readonly email?: string;
  readonly preferredUsername?: string;
  /** The directory of the account; the one of the address by default. */
  readonly tid?: string;
}

/** Changes to the next ID token, for the tests of a bad answer. */
export interface TokenTweaks {
  readonly aud?: string;
  readonly iss?: string;
  readonly nonce?: string;
}

interface PendingCode {
  readonly tenant: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly challenge: string;
  readonly nonce: string | null;
  readonly account: FakeAccount;
}

export class FakeMicrosoft {
  /** Who signs in at the authorization endpoint. */
  account: FakeAccount | null = null;
  /** Changes to the next ID token; cleared after use. */
  tweaks: TokenTweaks = {};
  /** The client secret the token endpoint accepts. */
  clientSecret = "";
  /** Directories Microsoft does not know, and the app it knows (null: any). */
  unknownTenant: string | null = null;
  knownClient: string | null = null;
  /** The number of the error the token endpoint answers the app itself with (I12). */
  appError: number | null = null;
  /** Requests to the token endpoint, for checks. */
  readonly tokenRequests: URLSearchParams[] = [];

  private readonly codes = new Map<string, PendingCode>();
  private server: Server | null = null;
  private base = "";
  private kid = "";
  private jwk: JWK | null = null;
  private privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"] | null = null;

  /** http://127.0.0.1:<port>, for MICROSOFT_LOGIN_URL. */
  get url(): string {
    return this.base;
  }

  async start(): Promise<void> {
    const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
    this.privateKey = privateKey;
    this.kid = randomBytes(8).toString("hex");
    this.jwk = { ...(await exportJWK(publicKey)), kid: this.kid, alg: "RS256", use: "sig" };
    this.server = createServer((request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        response.writeHead(500, { "content-type": "text/plain" }).end(String(error));
      });
    });
    await new Promise<void>((resolve) => {
      this.server?.listen(0, "127.0.0.1", resolve);
    });
    const { port } = this.server.address() as AddressInfo;
    this.base = `http://127.0.0.1:${port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server?.close(() => {
        resolve();
      });
    });
  }

  /** Listens again on the same port after stop(). */
  async restart(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server?.listen(Number(new URL(this.base).port), "127.0.0.1", resolve);
    });
  }

  reset(): void {
    this.account = null;
    this.tweaks = {};
    this.unknownTenant = null;
    this.knownClient = null;
    this.appError = null;
    this.codes.clear();
    this.tokenRequests.length = 0;
  }

  /**
   * Plays the browser at Microsoft: follows the address of the start and returns where
   * Microsoft sends the browser back (the callback of Hakerl with code and state).
   */
  async authorize(startLocation: string): Promise<URL> {
    const response = await fetch(startLocation, { redirect: "manual" });
    const location = response.headers.get("location");
    if (response.status !== 302 || !location) {
      throw new Error(`The authorization endpoint answered ${response.status}`);
    }
    return new URL(location);
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", this.base);
    const match = /^\/([^/]+)\/(.+)$/.exec(url.pathname);
    const tenant = match?.[1] ?? "";
    const rest = match?.[2] ?? "";
    const issuer = `${this.base}/${tenant}/v2.0`;
    if (tenant === this.unknownTenant) {
      json(response, 400, { error: "invalid_tenant", error_codes: [90002] });
      return;
    }
    if (request.method === "GET" && rest === "v2.0/.well-known/openid-configuration") {
      json(response, 200, {
        issuer,
        authorization_endpoint: `${this.base}/${tenant}/oauth2/v2.0/authorize`,
        token_endpoint: `${this.base}/${tenant}/oauth2/v2.0/token`,
        jwks_uri: `${this.base}/${tenant}/discovery/v2.0/keys`,
        response_types_supported: ["code", "id_token", "code id_token"],
        response_modes_supported: ["query", "fragment", "form_post"],
        subject_types_supported: ["pairwise"],
        id_token_signing_alg_values_supported: ["RS256"],
        scopes_supported: ["openid", "profile", "email", "offline_access"],
        token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
        claims_supported: ["sub", "iss", "aud", "exp", "iat", "nonce", "oid", "tid", "email"],
      });
      return;
    }
    if (request.method === "GET" && rest === "discovery/v2.0/keys") {
      json(response, 200, { keys: [this.jwk] });
      return;
    }
    if (request.method === "GET" && rest === "oauth2/v2.0/authorize") {
      this.authorizeEndpoint(url, tenant, response);
      return;
    }
    if (request.method === "POST" && rest === "oauth2/v2.0/token") {
      await this.tokenEndpoint(request, response, tenant, issuer);
      return;
    }
    json(response, 404, { error: "not_found" });
  }

  private authorizeEndpoint(url: URL, tenant: string, response: ServerResponse): void {
    const query = url.searchParams;
    const redirectUri = query.get("redirect_uri") ?? "";
    const back = new URL(redirectUri);
    const state = query.get("state");
    if (state !== null) back.searchParams.set("state", state);
    const account = this.account;
    if (
      !account ||
      query.get("response_type") !== "code" ||
      query.get("code_challenge_method") !== "S256" ||
      !query.get("code_challenge")
    ) {
      back.searchParams.set("error", account ? "invalid_request" : "access_denied");
      response.writeHead(302, { location: back.href }).end();
      return;
    }
    const code = randomBytes(24).toString("base64url");
    this.codes.set(code, {
      tenant,
      clientId: query.get("client_id") ?? "",
      redirectUri,
      challenge: query.get("code_challenge") ?? "",
      nonce: query.get("nonce"),
      account,
    });
    back.searchParams.set("code", code);
    response.writeHead(302, { location: back.href }).end();
  }

  private async tokenEndpoint(
    request: IncomingMessage,
    response: ServerResponse,
    tenant: string,
    issuer: string,
  ): Promise<void> {
    const body = new URLSearchParams(await readBody(request));
    this.tokenRequests.push(body);
    const [basicId, basicSecret] = basic(request.headers.authorization);
    const clientId = body.get("client_id") ?? basicId;
    const clientSecret = body.get("client_secret") ?? basicSecret;
    if (body.get("grant_type") === "client_credentials") {
      // The app asks in its own name; the numbers are the ones of Entra ID.
      const error =
        this.appError ??
        (this.knownClient !== null && clientId !== this.knownClient
          ? 700016
          : clientSecret === this.clientSecret
            ? null
            : 7000215);
      if (error === null) {
        json(response, 200, { token_type: "Bearer", expires_in: 3599, access_token: "wegwerfen" });
      } else {
        json(response, error === 700016 ? 400 : 401, {
          error: error === 700016 ? "unauthorized_client" : "invalid_client",
          error_description: `AADSTS${String(error)}: Text mit der Kennung ${clientId ?? ""}`,
          error_codes: [error],
        });
      }
      return;
    }
    const code = body.get("code") ?? "";
    const pending = this.codes.get(code);
    this.codes.delete(code);
    if (body.get("grant_type") !== "authorization_code" || !pending) {
      json(response, 400, { error: "invalid_grant" });
      return;
    }
    if (clientId !== pending.clientId || clientSecret !== this.clientSecret) {
      json(response, 401, { error: "invalid_client" });
      return;
    }
    const verifier = body.get("code_verifier") ?? "";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    if (
      challenge !== pending.challenge ||
      body.get("redirect_uri") !== pending.redirectUri ||
      tenant !== pending.tenant
    ) {
      json(response, 400, { error: "invalid_grant" });
      return;
    }
    const { account } = pending;
    const tweaks = this.tweaks;
    this.tweaks = {};
    const claims: Record<string, unknown> = {
      oid: account.oid,
      tid: account.tid ?? tenant,
      name: "Test",
      ...(account.email === undefined ? {} : { email: account.email }),
      ...(account.preferredUsername === undefined
        ? {}
        : { preferred_username: account.preferredUsername }),
    };
    const nonce = tweaks.nonce ?? pending.nonce;
    if (nonce !== null) claims["nonce"] = nonce;
    if (!this.privateKey) throw new Error("not started");
    const idToken = await new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: this.kid, typ: "JWT" })
      .setIssuer(tweaks.iss ?? issuer)
      .setAudience(tweaks.aud ?? pending.clientId)
      .setSubject(`sub-${account.oid}`)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(this.privateKey);
    json(response, 200, {
      token_type: "Bearer",
      scope: "openid profile email",
      expires_in: 3600,
      access_token: randomBytes(24).toString("base64url"),
      id_token: idToken,
    });
  }
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function basic(header: string | undefined): [string | null, string | null] {
  if (!header?.startsWith("Basic ")) return [null, null];
  const [id, secret] = Buffer.from(header.slice(6), "base64").toString("utf8").split(":");
  return [id ? decodeURIComponent(id) : null, secret ? decodeURIComponent(secret) : null];
}
