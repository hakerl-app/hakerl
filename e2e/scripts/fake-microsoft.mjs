// A stand-in for the sign-in of Microsoft (Entra ID, v2.0 endpoints) for the browser tests
// of F2, started by start-api.mjs. The authorization endpoint shows a small page that asks
// for the address of the Microsoft account, as Microsoft does; the Microsoft account of an
// address has always the same object id. No browser test calls Microsoft.
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer } from "node:http";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const kid = randomBytes(8).toString("hex");
const jwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" };

/** The codes handed out and not yet redeemed. */
const codes = new Map();

/** The object id of the Microsoft account of an address: a GUID made from it. */
export function objectIdOf(email) {
  const hex = createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const base64url = (value) => Buffer.from(value).toString("base64url");

function idToken(claims) {
  const header = base64url(JSON.stringify({ alg: "RS256", kid, typ: "JWT" }));
  const body = base64url(JSON.stringify(claims));
  const signature = sign("RSA-SHA256", Buffer.from(`${header}.${body}`), privateKey);
  return `${header}.${body}.${signature.toString("base64url")}`;
}

function json(response, status, body) {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

const escape = (value) => value.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`);

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

/** The page "Anmelden" of the stand-in: one field for the address and a button. */
function accountPage(query) {
  const hidden = [...query.entries()]
    .map(([name, value]) => `<input type="hidden" name="${escape(name)}" value="${escape(value)}">`)
    .join("");
  return `<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Microsoft (Test)</title></head>
<body><main><h1>Microsoft-Konto (Test)</h1>
<form method="post" action="approve">${hidden}
<label>E-Mail-Adresse <input name="login" type="email" autocomplete="off"></label>
<button type="submit">Weiter</button>
<button type="submit" name="deny" value="1">Abbrechen</button>
</form></main></body></html>`;
}

/**
 * Starts the stand-in on 127.0.0.1 and returns its address, for MICROSOFT_LOGIN_URL.
 * `backTo` is the origin of the web app of the tests: the browser goes back there instead of
 * to the address of the app (Einstellungen → System), which has no server in the tests. The
 * redirect URI itself, as the token endpoint checks it, stays the one Hakerl sent.
 */
export function startFakeMicrosoft(port, backTo) {
  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      response.writeHead(500, { "content-type": "text/plain" }).end(String(error));
    });
  });
  const origin = `http://127.0.0.1:${String(port)}`;

  async function handle(request, response) {
    const url = new URL(request.url ?? "/", origin);
    const match = /^\/([^/]+)\/(.+)$/.exec(url.pathname);
    const tenant = match?.[1] ?? "";
    const rest = match?.[2] ?? "";
    const issuer = `${origin}/${tenant}/v2.0`;
    if (request.method === "GET" && rest === "v2.0/.well-known/openid-configuration") {
      json(response, 200, {
        issuer,
        authorization_endpoint: `${origin}/${tenant}/oauth2/v2.0/authorize`,
        token_endpoint: `${origin}/${tenant}/oauth2/v2.0/token`,
        jwks_uri: `${origin}/${tenant}/discovery/v2.0/keys`,
        response_types_supported: ["code"],
        response_modes_supported: ["query"],
        subject_types_supported: ["pairwise"],
        id_token_signing_alg_values_supported: ["RS256"],
        scopes_supported: ["openid", "profile", "email"],
        token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
      });
      return;
    }
    if (request.method === "GET" && rest === "discovery/v2.0/keys") {
      json(response, 200, { keys: [jwk] });
      return;
    }
    if (request.method === "GET" && rest === "oauth2/v2.0/authorize") {
      response
        .writeHead(200, { "content-type": "text/html; charset=utf-8" })
        .end(accountPage(url.searchParams));
      return;
    }
    if (request.method === "POST" && rest === "oauth2/v2.0/approve") {
      const form = new URLSearchParams(await readBody(request));
      const registered = new URL(form.get("redirect_uri") ?? "");
      const back = new URL(`${registered.pathname}${registered.search}`, backTo);
      const state = form.get("state");
      if (state !== null) back.searchParams.set("state", state);
      const login = (form.get("login") ?? "").trim();
      if (form.get("deny") || login === "") {
        back.searchParams.set("error", "access_denied");
      } else {
        const code = randomBytes(24).toString("base64url");
        codes.set(code, {
          tenant,
          clientId: form.get("client_id") ?? "",
          redirectUri: form.get("redirect_uri") ?? "",
          challenge: form.get("code_challenge") ?? "",
          nonce: form.get("nonce"),
          login,
        });
        back.searchParams.set("code", code);
      }
      response.writeHead(302, { location: back.href }).end();
      return;
    }
    if (request.method === "POST" && rest === "oauth2/v2.0/token") {
      const body = new URLSearchParams(await readBody(request));
      const code = body.get("code") ?? "";
      const pending = codes.get(code);
      codes.delete(code);
      const verifier = body.get("code_verifier") ?? "";
      // Hakerl sends the client secret it stores sealed: any one does here.
      const basic = request.headers.authorization?.startsWith("Basic ") ?? false;
      if (!basic && !body.get("client_secret")) {
        json(response, 401, { error: "invalid_client" });
        return;
      }
      // "Verbindung prüfen" (I12): the app signs in as itself, nobody takes part.
      if (body.get("grant_type") === "client_credentials") {
        json(response, 200, {
          token_type: "Bearer",
          expires_in: 3599,
          access_token: randomBytes(24).toString("base64url"),
        });
        return;
      }
      if (
        !pending ||
        body.get("grant_type") !== "authorization_code" ||
        createHash("sha256").update(verifier).digest("base64url") !== pending.challenge ||
        body.get("redirect_uri") !== pending.redirectUri ||
        tenant !== pending.tenant
      ) {
        json(response, 400, { error: "invalid_grant" });
        return;
      }
      const now = Math.floor(Date.now() / 1000);
      json(response, 200, {
        token_type: "Bearer",
        scope: "openid profile email",
        expires_in: 3600,
        access_token: randomBytes(24).toString("base64url"),
        id_token: idToken({
          iss: issuer,
          aud: pending.clientId,
          sub: `sub-${objectIdOf(pending.login)}`,
          iat: now,
          exp: now + 3600,
          oid: objectIdOf(pending.login),
          tid: tenant,
          name: "Test",
          preferred_username: pending.login,
          ...(pending.nonce ? { nonce: pending.nonce } : {}),
        }),
      });
      return;
    }
    json(response, 404, { error: "not_found" });
  }

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      resolve({ url: origin, close: () => server.close() });
    });
  });
}
