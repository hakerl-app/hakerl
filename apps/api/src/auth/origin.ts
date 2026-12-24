import type { IncomingHttpHeaders } from "node:http";

/** The first value of a header that may hold a list ("a, b"), trimmed. */
function first(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const head = raw?.split(",")[0]?.trim();
  return head === "" ? undefined : head;
}

/**
 * The origin of Hakerl itself as the browser sees it, for comparing with the Origin header of
 * a request. It follows the rules of Express for `req.protocol` and `req.host` with a hop
 * count in "trust proxy": with at least one trusted proxy, X-Forwarded-Proto and
 * X-Forwarded-Host count; without, the connection and the Host header do. The CSRF check of
 * the AuthGuard and the live connection (D6) use this one function, so that both agree.
 *
 * @param encrypted whether the connection to this server is TLS
 * @param trustedHops TRUST_PROXY_HOPS
 */
export function expectedOrigin(
  headers: IncomingHttpHeaders,
  encrypted: boolean,
  trustedHops: number,
): string | null {
  const own = encrypted ? "https" : "http";
  const trusted = trustedHops > 0;
  // Some proxies forward the upgrade of a WebSocket as "ws" or "wss" (http-proxy, behind vite).
  const forwarded = trusted ? first(headers["x-forwarded-proto"]) : undefined;
  const protocol = forwarded === "ws" ? "http" : forwarded === "wss" ? "https" : (forwarded ?? own);
  const host = (trusted ? first(headers["x-forwarded-host"]) : undefined) ?? first(headers.host);
  return host ? `${protocol}://${host}` : null;
}
