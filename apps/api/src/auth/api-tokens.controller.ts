import {
  type ApiTokenInfo,
  type CreateApiTokenRequest,
  createApiTokenSchema,
  type CreatedApiToken,
} from "@hakerl/shared";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { Request } from "express";

import { clientOf } from "../common/client-info.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ApiTokensService } from "./api-tokens.service.js";
import { Auth, type AuthContext, SessionOnly, withSession } from "./auth.decorators.js";

/**
 * The own access tokens (F5): list, make, revoke. Only with a session: a token never makes or
 * sees tokens. Making one asks for the password again, so it is rate-limited like signing in.
 */
@SessionOnly()
@Controller("auth/tokens")
export class ApiTokensController {
  constructor(
    private readonly tokens: ApiTokensService,
    private readonly live: LiveEventsService,
  ) {}

  @Get()
  list(@Auth() auth: AuthContext): Promise<ApiTokenInfo[]> {
    return this.tokens.list(auth.user.id);
  }

  /** The answer holds the token itself, once; afterwards only its last four characters. */
  @UseGuards(ThrottlerGuard)
  @Post()
  async create(
    @Auth() auth: AuthContext,
    @Body({ schema: createApiTokenSchema }) body: CreateApiTokenRequest,
    @Req() request: Request,
  ): Promise<CreatedApiToken> {
    const made = await this.tokens.create(
      auth.user,
      withSession(auth).session.id,
      body,
      clientOf(request),
    );
    // The other windows of the user show the new token in their list (D6).
    this.live.me(auth.user.id);
    return made;
  }

  @Delete(":id")
  @HttpCode(204)
  async revoke(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
  ): Promise<void> {
    await this.tokens.revoke(auth.user.id, id, clientOf(request));
    this.live.me(auth.user.id);
  }
}
