import {
  type ChangePasswordInput,
  changePasswordSchema,
  type CurrentUser,
  type LoginInput,
  type LoginNextStep,
  loginSchema,
  type RecoveryCodes,
  type RecoveryCodesInput,
  recoveryCodesSchema,
  type SecondFactorInput,
  secondFactorSchema,
  type SessionInfo,
  type SignInEntry,
  type TwoFactorDisableInput,
  twoFactorDisableSchema,
  type TwoFactorEnableInput,
  twoFactorEnableSchema,
  type TwoFactorPolicy,
  type TwoFactorPolicyInput,
  twoFactorPolicySchema,
  type TwoFactorSetup,
  type TwoFactorSetupInput,
  twoFactorSetupSchema,
  type TwoFactorStatus,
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
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { Request, Response } from "express";

import { clientOf } from "../common/client-info.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import {
  AllowPendingPasswordChange,
  AllowTwoFactorSetup,
  Auth,
  type AuthContext,
  Public,
  Roles,
  SessionOnly,
  withSession,
} from "./auth.decorators.js";
import { AuthService, toCurrentUser } from "./auth.service.js";
import {
  LOGIN_TICKET_COOKIE,
  loginTicketCookieOptions,
  readLoginTicket,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "./session-cookie.js";
import { TwoFactorService } from "./two-factor.service.js";

// Signing in, the own sessions, password and second factor: never with an access token (F5).
@SessionOnly()
@Controller()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly twoFactor: TwoFactorService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Signs in. Without a second factor the answer is the user and the session cookie. With
   * one, the right password opens nothing yet: the answer is 202 with `next`, and a
   * short-lived cookie holds the ticket for the second step (I4).
   * Rate-limited per client address (LOGIN_RATE_LIMIT).
   */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Post("auth/login")
  @HttpCode(200)
  async login(
    @Body({ schema: loginSchema }) body: LoginInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CurrentUser | LoginNextStep> {
    const result = await this.auth.login(body.email, body.password, clientOf(request));
    if ("ticket" in result) {
      response
        .status(202)
        .cookie(
          LOGIN_TICKET_COOKIE,
          result.ticket,
          loginTicketCookieOptions(request, this.env.PUBLIC_MODE),
        );
      return { next: "SECOND_FACTOR" };
    }
    response.cookie(
      SESSION_COOKIE,
      result.token,
      sessionCookieOptions(request, this.env.PUBLIC_MODE),
    );
    return toCurrentUser(result.user);
  }

  /**
   * The second step of a sign-in: a code of the authenticator app or a recovery code. Only
   * now the session cookie is set.
   */
  @Public()
  @UseGuards(ThrottlerGuard)
  @Post("auth/login/second-factor")
  @HttpCode(200)
  async secondFactor(
    @Body({ schema: secondFactorSchema }) body: SecondFactorInput,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CurrentUser> {
    const { token, user } = await this.auth.completeLogin(
      readLoginTicket(request),
      body.code,
      clientOf(request),
    );
    const { maxAge: _maxAge, ...ticketOptions } = loginTicketCookieOptions(
      request,
      this.env.PUBLIC_MODE,
    );
    response
      .clearCookie(LOGIN_TICKET_COOKIE, ticketOptions)
      .cookie(SESSION_COOKIE, token, sessionCookieOptions(request, this.env.PUBLIC_MODE));
    return toCurrentUser(user);
  }

  @AllowPendingPasswordChange()
  @AllowTwoFactorSetup()
  @Post("auth/logout")
  @HttpCode(204)
  async logout(
    @Auth() auth: AuthContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(withSession(auth), clientOf(request));
    const { maxAge: _maxAge, ...options } = sessionCookieOptions(request, this.env.PUBLIC_MODE);
    response.clearCookie(SESSION_COOKIE, options);
  }

  @AllowPendingPasswordChange()
  @AllowTwoFactorSetup()
  @SessionOnly(false)
  @Get("auth/me")
  me(@Auth() auth: AuthContext): CurrentUser {
    return toCurrentUser(auth.user);
  }

  /** Changes the own password and signs out all other browsers of this user. */
  @AllowPendingPasswordChange()
  @AllowTwoFactorSetup()
  @Post("auth/password")
  @HttpCode(200)
  async changePassword(
    @Auth() auth: AuthContext,
    @Body({ schema: changePasswordSchema }) body: ChangePasswordInput,
    @Req() request: Request,
  ): Promise<CurrentUser> {
    return toCurrentUser(
      await this.auth.changePassword(
        withSession(auth),
        body.currentPassword,
        body.newPassword,
        clientOf(request),
      ),
    );
  }

  @Get("auth/sessions")
  sessions(@Auth() auth: AuthContext): Promise<SessionInfo[]> {
    return this.auth.listSessions(withSession(auth));
  }

  /** The own last sign-ins, failed ones too (I5). */
  @Get("auth/sign-ins")
  signIns(@Auth() auth: AuthContext): Promise<SignInEntry[]> {
    return this.auth.signIns(auth.user.id);
  }

  @Delete("auth/sessions/:id")
  @HttpCode(204)
  async revokeSession(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
  ): Promise<void> {
    await this.auth.revokeSession(withSession(auth), id, clientOf(request));
  }

  /** Where the signed-in user stands with the second factor (I4). */
  @AllowPendingPasswordChange()
  @AllowTwoFactorSetup()
  @Get("auth/two-factor")
  twoFactorStatus(@Auth() auth: AuthContext): Promise<TwoFactorStatus> {
    return this.twoFactor.status(auth.user);
  }

  /** Starts setting up a second factor: the secret for the authenticator app. */
  @AllowTwoFactorSetup()
  @Post("auth/two-factor/setup")
  @HttpCode(200)
  setUpTwoFactor(
    @Auth() auth: AuthContext,
    @Body({ schema: twoFactorSetupSchema }) body: TwoFactorSetupInput,
  ): Promise<TwoFactorSetup> {
    return this.twoFactor.beginSetup(auth.user, body.password, withSession(auth).session.id);
  }

  /** Switches the second factor on with a first code. The answer shows the recovery codes once. */
  @AllowTwoFactorSetup()
  @Post("auth/two-factor/enable")
  @HttpCode(200)
  enableTwoFactor(
    @Auth() auth: AuthContext,
    @Body({ schema: twoFactorEnableSchema }) body: TwoFactorEnableInput,
    @Req() request: Request,
  ): Promise<RecoveryCodes> {
    return this.twoFactor.enable(
      auth.user,
      body.code,
      withSession(auth).session.id,
      clientOf(request),
    );
  }

  @Post("auth/two-factor/disable")
  @HttpCode(204)
  async disableTwoFactor(
    @Auth() auth: AuthContext,
    @Body({ schema: twoFactorDisableSchema }) body: TwoFactorDisableInput,
    @Req() request: Request,
  ): Promise<void> {
    await this.twoFactor.disable(auth.user, body.password, body.code, clientOf(request));
  }

  @Post("auth/two-factor/recovery-codes")
  @HttpCode(200)
  newRecoveryCodes(
    @Auth() auth: AuthContext,
    @Body({ schema: recoveryCodesSchema }) body: RecoveryCodesInput,
    @Req() request: Request,
  ): Promise<RecoveryCodes> {
    return this.twoFactor.newRecoveryCodes(auth.user, body.password, clientOf(request));
  }

  /** The rule of the installation: whether everybody needs a second factor. */
  @AllowPendingPasswordChange()
  @AllowTwoFactorSetup()
  @Get("auth/policy")
  policy(): Promise<TwoFactorPolicy> {
    return this.twoFactor.policy();
  }

  // Also for an admin who has no second factor yet: who made the rule can take it back.
  @AllowTwoFactorSetup()
  @Roles("ADMIN")
  @Put("auth/policy")
  setPolicy(
    @Auth() auth: AuthContext,
    @Body({ schema: twoFactorPolicySchema }) body: TwoFactorPolicyInput,
    @Req() request: Request,
  ): Promise<TwoFactorPolicy> {
    return this.twoFactor.setPolicy(body.twoFactorRequired, {
      actorId: auth.user.id,
      client: clientOf(request),
    });
  }

  /**
   * Takes the second factor off somebody's account, for a person who lost phone and codes.
   * Signs that person out everywhere.
   */
  @Roles("ADMIN")
  @Delete("users/:id/two-factor")
  @HttpCode(204)
  async resetTwoFactor(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
  ): Promise<void> {
    await this.twoFactor.reset(id, { actorId: auth.user.id, client: clientOf(request) });
  }
}
