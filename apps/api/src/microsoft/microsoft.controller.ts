import {
  type AuthOptions,
  type MicrosoftCheck,
  type MicrosoftLink,
  type MicrosoftLoginInfo,
  type UpdateMicrosoftLoginRequest,
  updateMicrosoftLoginSchema,
} from "@hakerl/shared";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { CookieOptions, Request, Response } from "express";

import { recordAudit } from "../audit/audit-entry.js";
import {
  AllowPendingPasswordChange,
  AllowTwoFactorSetup,
  Auth,
  type AuthContext,
  Public,
  Roles,
  SessionOnly,
} from "../auth/auth.decorators.js";
import {
  LOGIN_TICKET_COOKIE,
  loginTicketCookieOptions,
  readSealedCookie,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "../auth/session-cookie.js";
import { ApiError } from "../common/api-error.js";
import { CheckLimit } from "../common/check-limit.js";
import { clientOf } from "../common/client-info.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import { PasskeysService } from "../passkeys/passkeys.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import {
  MICROSOFT_FLOW_MINUTES,
  MicrosoftLoginFailure,
  MicrosoftLoginService,
} from "./microsoft-login.service.js";
import { MicrosoftOidc } from "./microsoft-oidc.js";
import { MicrosoftSettingsService } from "./microsoft-settings.service.js";

/** Holds state, nonce and PKCE key between the start and the callback, sealed. */
const FLOW_COOKIE = "hakerl_microsoft";
const FLOW_PATH = "/api/auth/microsoft";
/** Where to go after the sign-in when nothing else is named. */
const HOME = "/";

/** An own path of the app to go to after the sign-in; anything else becomes "/". */
export function ownPath(value: unknown): string {
  if (typeof value !== "string" || value.length > 1000) return HOME;
  // A path of this app: not "//host", not "/\host" (browsers read both as another host),
  // nothing of the API and no control characters.
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return HOME;
  if (value === "/api" || value.startsWith("/api/")) return HOME;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return HOME;
  return value;
}

/**
 * The sign-in with a Microsoft account (F2, spec 4.21): the settings for admins, the
 * start and the callback for everybody, the own connection. Never with an access token.
 */
@SessionOnly()
@Controller()
export class MicrosoftController {
  private readonly limit = new CheckLimit();

  constructor(
    private readonly settings: MicrosoftSettingsService,
    private readonly login: MicrosoftLoginService,
    private readonly oidc: MicrosoftOidc,
    private readonly prisma: PrismaService,
    private readonly live: LiveEventsService,
    private readonly passkeys: PasskeysService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private flowCookieOptions(request: Request): CookieOptions {
    return {
      httpOnly: true,
      // Lax: the browser sends it along when Microsoft sends it back with a plain link.
      sameSite: "lax",
      secure: this.env.PUBLIC_MODE || request.secure,
      path: FLOW_PATH,
      maxAge: MICROSOFT_FLOW_MINUTES * 60 * 1000,
    };
  }

  private async logged(
    auth: AuthContext,
    request: Request,
    info: MicrosoftLoginInfo,
    details: Record<string, boolean>,
  ): Promise<MicrosoftLoginInfo> {
    await recordAudit(this.prisma, {
      kind: "SYSTEM_SETTINGS",
      actorId: auth.user.id,
      client: clientOf(request),
      details: { area: "microsoft", ...details },
    });
    // The other admins see the new state at once.
    this.live.settings();
    return info;
  }

  @Roles("ADMIN")
  @Get("system/microsoft")
  info(): Promise<MicrosoftLoginInfo> {
    return this.settings.info();
  }

  @Roles("ADMIN")
  @Put("system/microsoft")
  async set(
    @Auth() auth: AuthContext,
    @Body({ schema: updateMicrosoftLoginSchema }) body: UpdateMicrosoftLoginRequest,
    @Req() request: Request,
  ): Promise<MicrosoftLoginInfo> {
    return this.logged(auth, request, await this.settings.set(body), {
      enabled: body.enabled,
      secret: body.clientSecret !== undefined,
    });
  }

  @Roles("ADMIN")
  @Delete("system/microsoft")
  async remove(@Auth() auth: AuthContext, @Req() request: Request): Promise<MicrosoftLoginInfo> {
    return this.logged(auth, request, await this.settings.remove(), { removed: true });
  }

  /** "Verbindung prüfen" (I12), also before the sign-in is switched on. */
  @Roles("ADMIN")
  @Post("system/microsoft/check")
  @HttpCode(200)
  async check(@Auth() auth: AuthContext, @Req() request: Request): Promise<MicrosoftCheck> {
    this.limit.take(auth.user.id);
    const result = await this.oidc.check(await this.settings.forCheck());
    await recordAudit(this.prisma, {
      kind: "CONNECTION_CHECKED",
      actorId: auth.user.id,
      client: clientOf(request),
      details: { area: "microsoft", ok: result.state === "OK" },
    });
    return result;
  }

  /** Which ways to sign in the login page offers; for everybody. */
  @Public()
  @Get("auth/options")
  async options(): Promise<AuthOptions> {
    const [microsoft, passkeyOrigin] = await Promise.all([
      this.settings.available(),
      this.passkeys.origin(),
    ]);
    return { microsoft, passkeyOrigin };
  }

  /**
   * Sends the browser to Microsoft. The page to open afterwards travels in the sealed cookie,
   * never through Microsoft. Rate-limited like the sign-in with a password.
   */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Get("auth/microsoft/start")
  async start(
    @Query("from") from: unknown,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const target = ownPath(from);
    try {
      const { url, cookie } = await this.login.start(target);
      response.cookie(FLOW_COOKIE, cookie, this.flowCookieOptions(request)).redirect(302, url);
    } catch (error) {
      if (!(error instanceof MicrosoftLoginFailure)) throw error;
      response.redirect(302, backToLogin(error.code, target));
    }
  }

  /**
   * Where Microsoft sends the browser back. Every answer is a redirect: to the page named at
   * the start, to the login page for the second factor, or to the login page with the reason.
   */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Get("auth/microsoft/callback")
  async callback(@Req() request: Request, @Res() response: Response): Promise<void> {
    const cookie = readSealedCookie(request, FLOW_COOKIE);
    const query = new URLSearchParams(request.originalUrl.split("?")[1] ?? "");
    const { maxAge: _maxAge, ...flowOptions } = this.flowCookieOptions(request);
    // One way back per start: the cookie goes whatever happens.
    response.clearCookie(FLOW_COOKIE, flowOptions);
    try {
      const result = await this.login.finish(query, cookie, clientOf(request));
      if ("ticket" in result) {
        response
          .cookie(
            LOGIN_TICKET_COOKIE,
            result.ticket,
            loginTicketCookieOptions(request, this.env.PUBLIC_MODE),
          )
          .redirect(302, backToLogin("second-factor", result.from));
        return;
      }
      response
        .cookie(SESSION_COOKIE, result.token, sessionCookieOptions(request, this.env.PUBLIC_MODE))
        .redirect(302, result.from);
    } catch (error) {
      if (!(error instanceof MicrosoftLoginFailure)) throw error;
      response.redirect(302, backToLogin(error.code, this.login.fromOf(cookie) ?? HOME));
    }
  }

  @AllowPendingPasswordChange()
  @AllowTwoFactorSetup()
  @Get("auth/microsoft")
  link(@Auth() auth: AuthContext): Promise<MicrosoftLink> {
    return this.login.link(auth.user.id);
  }

  @Delete("auth/microsoft")
  unlink(@Auth() auth: AuthContext, @Req() request: Request): Promise<MicrosoftLink> {
    return this.login.unlink(auth.user.id, auth.user.id, clientOf(request));
  }

  @Roles("ADMIN")
  @Delete("users/:id/microsoft")
  async unlinkUser(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
  ): Promise<MicrosoftLink> {
    const exists = await this.prisma.user.count({ where: { id } });
    if (!exists) throw new ApiError(404, "NOT_FOUND", "User not found");
    return this.login.unlink(auth.user.id, id, clientOf(request));
  }
}

/** The login page with the outcome in `?microsoft=` and the page to open afterwards. */
function backToLogin(outcome: string, from: string): string {
  const query = new URLSearchParams({ microsoft: outcome });
  if (from !== HOME) query.set("from", from);
  return `/login?${query.toString()}`;
}
