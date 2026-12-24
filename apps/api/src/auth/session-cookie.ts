import { createHash, randomBytes } from "node:crypto";

import { LOGIN_TICKET_MINUTES, SESSION_IDLE_DAYS } from "@hakerl/shared";
import type { CookieOptions, Request } from "express";

export const SESSION_COOKIE = "hakerl_session";

/** An HTTP request of Express, or the upgrade request of the live connection (D6). */
interface WithCookies {
  readonly headers: { readonly cookie?: string | undefined };
}
/** Holds the ticket between the right password and the second factor (I4). */
export const LOGIN_TICKET_COOKIE = "hakerl_login";
/** Holds the open request to a device while a passkey is added or used (I13). */
export const PASSKEY_COOKIE = "hakerl_passkey";
export const SESSION_IDLE_MS = SESSION_IDLE_DAYS * 24 * 60 * 60 * 1000;

/** Filter for "sessions that can still be used": used within the last 30 days. */
export function liveSessionWhere(now: number = Date.now()): { lastUsedAt: { gt: Date } } {
  return { lastUsedAt: { gt: new Date(now - SESSION_IDLE_MS) } };
}

/** 256 random bits; only the SHA-256 hash of this value is stored. */
export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Reads the session token from the Cookie header (no cookie library needed for one value). */
export function readSessionToken(request: WithCookies): string | undefined {
  return readCookie(request, SESSION_COOKIE);
}

/** Reads the ticket of a sign-in that waits for its second factor. */
export function readLoginTicket(request: WithCookies): string | undefined {
  return readCookie(request, LOGIN_TICKET_COOKIE);
}

/** Reads the token of an open request to a device (I13). */
export function readPasskeyCookie(request: WithCookies): string | undefined {
  return readCookie(request, PASSKEY_COOKIE);
}

/** Reads a value sealed with SecretBox ("v1.…"), e.g. the cookie of a sign-in with Microsoft. */
export function readSealedCookie(request: WithCookies, name: string): string | undefined {
  return readCookie(request, name, /^v1\.[A-Za-z0-9_.-]{20,4000}$/);
}

function readCookie(
  request: WithCookies,
  name: string,
  form = /^[A-Za-z0-9_-]{20,100}$/,
): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() === name) {
      const value = part.slice(separator + 1).trim();
      return form.test(value) ? value : undefined;
    }
  }
  return undefined;
}

/**
 * httpOnly: scripts cannot read it. SameSite=Lax: not sent with cross-site POSTs.
 * Secure whenever the request arrived over HTTPS (as reported by the trusted proxy), and
 * always in public mode: there a cookie is never valid without HTTPS (spec 4.8).
 */
export function sessionCookieOptions(request: Request, publicMode: boolean): CookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: publicMode || request.secure,
    path: "/",
    maxAge: SESSION_IDLE_MS,
  };
}

/** The cookie of the ticket: like the session cookie, but only for the sign-in, for minutes. */
export function loginTicketCookieOptions(request: Request, publicMode: boolean): CookieOptions {
  return {
    ...sessionCookieOptions(request, publicMode),
    path: "/api/auth/login",
    maxAge: LOGIN_TICKET_MINUTES * 60 * 1000,
  };
}
