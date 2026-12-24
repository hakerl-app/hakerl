import {
  type CreatePasskeyRequest,
  createPasskeySchema,
  type CurrentUser,
  type DeletePasskeyRequest,
  deletePasskeySchema,
  PASSKEY_CHALLENGE_MINUTES,
  type PasskeyInfo,
  type PasskeyLoginRequest,
  passkeyLoginSchema,
  type PasskeyOptionsRequest,
  passkeyOptionsSchema,
  type PasskeysInfo,
} from "@hakerl/shared";
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/server";
import type { CookieOptions, Request, Response } from "express";

import { Auth, type AuthContext, Public, SessionOnly } from "../auth/auth.decorators.js";
import { toCurrentUser } from "../auth/auth.service.js";
import {
  PASSKEY_COOKIE,
  readPasskeyCookie,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "../auth/session-cookie.js";
import { clientOf } from "../common/client-info.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PasskeysService } from "./passkeys.service.js";

/** Signing in with a passkey and the own passkeys (I13): never with an access token. */
@SessionOnly()
@Controller("auth/passkeys")
export class PasskeysController {
  constructor(
    private readonly passkeys: PasskeysService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get()
  list(@Auth() auth: AuthContext): Promise<PasskeysInfo> {
    return this.passkeys.list(auth.user.id);
  }

  /** Starts adding one. Rate-limited like a sign-in, as it checks the password. */
  @UseGuards(ThrottlerGuard)
  @Post("options")
  @HttpCode(200)
  async begin(
    @Auth() auth: AuthContext,
    @Body({ schema: passkeyOptionsSchema }) body: PasskeyOptionsRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicKeyCredentialCreationOptionsJSON> {
    const { options, token } = await this.passkeys.beginAdding(auth.user, body.password);
    response.cookie(PASSKEY_COOKIE, token, this.cookieOptions(request));
    return options;
  }

  @Post()
  async add(
    @Auth() auth: AuthContext,
    @Body({ schema: createPasskeySchema }) body: CreatePasskeyRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PasskeyInfo> {
    this.forget(request, response);
    return this.passkeys.add(auth.user, readPasskeyCookie(request), body, clientOf(request));
  }

  /** A POST, as it takes the password. */
  @UseGuards(ThrottlerGuard)
  @Post(":id/delete")
  @HttpCode(204)
  async remove(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: deletePasskeySchema }) body: DeletePasskeyRequest,
    @Req() request: Request,
  ): Promise<void> {
    await this.passkeys.remove(auth.user, id, body.password, clientOf(request));
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Post("login/options")
  @HttpCode(200)
  async beginLogin(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const { options, token } = await this.passkeys.beginLogin();
    response.cookie(PASSKEY_COOKIE, token, this.cookieOptions(request));
    return options;
  }

  @Public()
  @UseGuards(ThrottlerGuard)
  @Post("login")
  @HttpCode(200)
  async login(
    @Body({ schema: passkeyLoginSchema }) body: PasskeyLoginRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CurrentUser> {
    this.forget(request, response);
    const { token, user } = await this.passkeys.login(
      readPasskeyCookie(request),
      body,
      clientOf(request),
    );
    response.cookie(SESSION_COOKIE, token, sessionCookieOptions(request, this.env.PUBLIC_MODE));
    return toCurrentUser(user);
  }

  /** Like the session cookie, but only for these routes and for minutes. */
  private cookieOptions(request: Request): CookieOptions {
    return {
      ...sessionCookieOptions(request, this.env.PUBLIC_MODE),
      path: "/api/auth/passkeys",
      maxAge: PASSKEY_CHALLENGE_MINUTES * 60_000,
    };
  }

  private forget(request: Request, response: Response): void {
    const { maxAge: _maxAge, ...options } = this.cookieOptions(request);
    response.clearCookie(PASSKEY_COOKIE, options);
  }
}
