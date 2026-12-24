import { CSRF_HEADER, type SystemRole } from "@hakerl/shared";
import { type CanActivate, type ExecutionContext, Inject, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";

import { ApiError } from "../common/api-error.js";
import { clientOf } from "../common/client-info.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { noteActor } from "../live/live-origin.js";
import {
  ALLOW_PENDING_PASSWORD_CHANGE,
  ALLOW_TWO_FACTOR_SETUP,
  type AuthContext,
  IS_PUBLIC,
  REQUIRED_ROLES,
  SESSION_ONLY,
  setAuthContext,
} from "./auth.decorators.js";
import { AuthService } from "./auth.service.js";
import { ApiTokensService } from "./api-tokens.service.js";
import { expectedOrigin } from "./origin.js";
import { readSessionToken } from "./session-cookie.js";
import { TwoFactorService } from "./two-factor.service.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** What a token "nur lesen" may do: read, nothing else; a call of the AI counts as writing. */
const READ_METHODS = new Set(["GET", "HEAD"]);

/**
 * The secret of an `Authorization: Bearer …` header; null without such a header. Other
 * schemes (a proxy in front with Basic auth) are not ours and leave the request to the cookie.
 */
function readBearer(request: Request): string | null {
  const header = request.get("authorization");
  if (!header) return null;
  const match = /^Bearer(?:[ \t]+(\S*))?\s*$/i.exec(header);
  return match ? (match[1] ?? "") : null;
}

/**
 * Global guard for every route of the API (rules: each endpoint checks sign-in and
 * permission). In this order:
 *
 * 1. CSRF: state-changing requests need the custom header and, if the browser sends an Origin,
 *    it must be our own. A foreign site can neither set the header nor fake the Origin.
 *    A request with `Authorization: Bearer …` to a route that is not public is the one
 *    exception: no browser of a foreign site can set that header, as the API allows no CORS.
 * 2. Sign-in: a valid session cookie, unless the route is marked @Public(). Or an access token
 *    (F5), and then only the token, never the cookie as well (see `tokenAuth`).
 * 3. Temporary password: only routes marked @AllowPendingPasswordChange() until it is replaced.
 * 4. Second factor: where it is mandatory and the user has none yet, only routes marked
 *    @AllowTwoFactorSetup() (I4): a session without a second factor opens nothing else.
 * 5. Role: @Roles(...) if present.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly twoFactor: TwoFactorService,
    private readonly tokens: ApiTokensService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const targets = [context.getHandler(), context.getClass()];

    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, targets);
    const bearer = isPublic ? null : readBearer(request);
    if (bearer === null) this.checkCsrf(request);
    if (isPublic) return true;

    if (bearer !== null) {
      const auth = await this.tokenAuth(bearer, context);
      setAuthContext(request, auth);
      noteActor(auth.user.id);
      return true;
    }

    const token = readSessionToken(request);
    const auth = token ? await this.auth.authenticate(token) : null;
    if (!auth) {
      throw new ApiError(401, "UNAUTHENTICATED", "Sign-in required");
    }
    setAuthContext(request, auth);
    // Live events tell the tab of a change to the connections of who made it, nobody else.
    noteActor(auth.user.id);

    if (
      auth.user.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean | undefined>(ALLOW_PENDING_PASSWORD_CHANGE, targets)
    ) {
      throw new ApiError(
        403,
        "PASSWORD_CHANGE_REQUIRED",
        "The temporary password must be changed first",
      );
    }

    if (
      !this.reflector.getAllAndOverride<boolean | undefined>(ALLOW_TWO_FACTOR_SETUP, targets) &&
      (await this.twoFactor.setupRequired(auth.user))
    ) {
      throw new ApiError(
        403,
        "TWO_FACTOR_SETUP_REQUIRED",
        "A second factor has to be set up first",
      );
    }

    const roles = this.reflector.getAllAndOverride<SystemRole[] | undefined>(
      REQUIRED_ROLES,
      targets,
    );
    if (roles && !roles.includes(auth.user.role)) {
      throw new ApiError(403, "FORBIDDEN", "Not allowed");
    }
    return true;
  }

  /**
   * Signs a request in with an access token (F5, spec 4.8). The token opens fewer
   * doors than a session: no route marked @SessionOnly(), none for admins only (the request
   * acts with the role "Mitglied"), with "nur lesen" only GET; and none at all while the
   * password has to be changed or a second factor set up. In public mode only over HTTPS.
   */
  private async tokenAuth(secret: string, context: ExecutionContext): Promise<AuthContext> {
    const request = context.switchToHttp().getRequest<Request>();
    const targets = [context.getHandler(), context.getClass()];
    const client = clientOf(request);
    const found = await this.tokens.authenticate(secret, client);
    if (!found) {
      throw new ApiError(401, "UNAUTHENTICATED", "Unknown or expired access token");
    }
    const { user, token } = found;
    if (this.env.PUBLIC_MODE && !request.secure) {
      await this.tokens.refused(token, "PLAIN_HTTP", client);
      throw new ApiError(403, "TOKEN_NEEDS_HTTPS", "Access tokens only over HTTPS");
    }
    if (
      this.reflector.getAllAndOverride<boolean | undefined>(SESSION_ONLY, targets) ||
      this.reflector.getAllAndOverride<SystemRole[] | undefined>(REQUIRED_ROLES, targets)
    ) {
      await this.tokens.refused(token, "NOT_ALLOWED", client);
      throw new ApiError(403, "TOKEN_NOT_ALLOWED", "Not with an access token");
    }
    if (token.readOnly && !READ_METHODS.has(request.method)) {
      await this.tokens.refused(token, "READ_ONLY", client);
      throw new ApiError(403, "TOKEN_READ_ONLY", "The access token may only read");
    }
    if (user.mustChangePassword) {
      await this.tokens.refused(token, "PASSWORD_CHANGE", client);
      throw new ApiError(
        403,
        "PASSWORD_CHANGE_REQUIRED",
        "The temporary password must be changed first",
      );
    }
    if (await this.twoFactor.setupRequired(user)) {
      await this.tokens.refused(token, "TWO_FACTOR_SETUP", client);
      throw new ApiError(
        403,
        "TWO_FACTOR_SETUP_REQUIRED",
        "A second factor has to be set up first",
      );
    }
    if (!this.tokens.allow(token.id)) {
      await this.tokens.refused(token, "RATE_LIMITED", client);
      throw new ApiError(429, "API_RATE_LIMITED", "Too many requests with this access token");
    }
    // Rights only admins have never come with a token.
    return { user: { ...user, role: "MEMBER" }, token };
  }

  private checkCsrf(request: Request): void {
    if (SAFE_METHODS.has(request.method)) return;
    if (!request.get(CSRF_HEADER)) {
      throw new ApiError(403, "CSRF_REJECTED", `Missing ${CSRF_HEADER} header`);
    }
    // X-Forwarded-Host/-Proto of the trusted proxy count, as for the live connection (D6).
    const origin = request.get("origin");
    const own = expectedOrigin(
      request.headers,
      "encrypted" in request.socket && request.socket.encrypted === true,
      this.env.TRUST_PROXY_HOPS,
    );
    if (origin && origin !== own) {
      throw new ApiError(403, "CSRF_REJECTED", "Request from a foreign origin");
    }
  }
}
