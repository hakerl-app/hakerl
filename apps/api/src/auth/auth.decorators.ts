import type { SystemRole } from "@hakerl/shared";
import { createParamDecorator, type ExecutionContext, SetMetadata } from "@nestjs/common";
import type { Request } from "express";

import { ApiError } from "../common/api-error.js";
import type { ApiToken, Session, User } from "../generated/prisma/client.js";

/** A request of a signed-in browser: the user and the session of its cookie. */
export interface SessionAuth {
  readonly user: User;
  readonly session: Session;
}

/**
 * A request of a script with an access token (F5). The user acts with the role "Mitglied",
 * whatever the account's role is: rights only admins have do not come with a token.
 */
export interface TokenAuth {
  readonly user: User;
  readonly token: ApiToken;
}

export type AuthContext = SessionAuth | TokenAuth;

/**
 * The context of a request with a session. Routes that need the session are @SessionOnly(),
 * so a token never gets here; the check stays as a second lock.
 */
export function withSession(auth: AuthContext): SessionAuth {
  if (!("session" in auth)) {
    throw new ApiError(403, "TOKEN_NOT_ALLOWED", "Not with an access token");
  }
  return auth;
}

/** Authentication result per request, filled by AuthGuard. A WeakMap keeps Express types untouched. */
const contexts = new WeakMap<Request, AuthContext>();

export function setAuthContext(request: Request, auth: AuthContext): void {
  contexts.set(request, auth);
}

export const IS_PUBLIC = "hakerl:public";
export const ALLOW_PENDING_PASSWORD_CHANGE = "hakerl:allow-pending-password-change";
export const ALLOW_TWO_FACTOR_SETUP = "hakerl:allow-two-factor-setup";
export const REQUIRED_ROLES = "hakerl:roles";
export const SESSION_ONLY = "hakerl:session-only";

/** The route needs no sign-in. Every other route does. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** The route stays usable while the user still has to replace a temporary password. */
export const AllowPendingPasswordChange = () => SetMetadata(ALLOW_PENDING_PASSWORD_CHANGE, true);

/**
 * The route stays usable while the user still has to set up a second factor that is
 * mandatory (I4): signing out, looking at the own account, and the setup itself.
 */
export const AllowTwoFactorSetup = () => SetMetadata(ALLOW_TWO_FACTOR_SETUP, true);

/**
 * The route takes a session only, never an access token (F5): signing in, the own account and
 * its security, devices, tokens and the like. `@SessionOnly(false)` on a handler opens one
 * route of such a controller to tokens again.
 */
export const SessionOnly = (only = true) => SetMetadata(SESSION_ONLY, only);

/** The route needs one of these system roles. */
export const Roles = (...roles: SystemRole[]) => SetMetadata(REQUIRED_ROLES, roles);

/** Injects the authenticated user and session: `@Auth() auth: AuthContext`. */
export const Auth = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const auth = contexts.get(context.switchToHttp().getRequest<Request>());
  if (!auth) {
    throw new Error("@Auth() used on a route without authentication");
  }
  return auth;
});
