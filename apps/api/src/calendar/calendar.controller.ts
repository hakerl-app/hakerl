import {
  type CalendarFeedInfo,
  type CalendarFeedRequest,
  calendarFeedRequestSchema,
  type CalendarFeedState,
  type CreatedCalendarFeed,
} from "@hakerl/shared";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";

import {
  Auth,
  type AuthContext,
  Public,
  SessionOnly,
  withSession,
} from "../auth/auth.decorators.js";
import { expectedOrigin } from "../auth/origin.js";
import { ApiError } from "../common/api-error.js";
import { clientOf } from "../common/client-info.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { SystemSettingsService } from "../system/system-settings.service.js";
import { CalendarService } from "./calendar.service.js";

/** The secret part of a feed address and its ending, e.g. "Abc…xyz.ics". */
const FEED_FILE = /^([A-Za-z0-9_-]{43})\.ics$/;

/**
 * The address of the app as people reach it: the one set under Einstellungen → System, or
 * else the one this request came to (behind the trusted proxy).
 */
async function appUrlOf(
  system: SystemSettingsService,
  request: Request,
  env: Env,
): Promise<string | null> {
  const stored = await system.publicUrl();
  if (stored !== null) return stored.replace(/\/+$/, "");
  return expectedOrigin(
    request.headers,
    "encrypted" in request.socket && request.socket.encrypted === true,
    env.TRUST_PROXY_HOPS,
  );
}

/**
 * The own calendar subscription (F4): see it, make a new address, change what it shows,
 * delete it. Only with a session, never with an access token: the address is a secret of
 * its own.
 */
@SessionOnly()
@Controller("calendar/feed")
export class CalendarFeedController {
  constructor(
    private readonly calendar: CalendarService,
    private readonly system: SystemSettingsService,
    @Inject(ENV) private readonly env: Env,
    private readonly live: LiveEventsService,
  ) {}

  @Get()
  async state(@Auth() auth: AuthContext): Promise<CalendarFeedState> {
    return { feed: await this.calendar.state(auth.user.id) };
  }

  /** A new address, shown this one time; an earlier address stops working. */
  @Post()
  async create(
    @Auth() auth: AuthContext,
    @Body({ schema: calendarFeedRequestSchema }) body: CalendarFeedRequest,
    @Req() request: Request,
  ): Promise<CreatedCalendarFeed> {
    const { secret, feed } = await this.calendar.create(
      auth.user.id,
      withSession(auth).session.id,
      body.scope,
      clientOf(request),
    );
    const base = (await appUrlOf(this.system, request, this.env)) ?? "";
    // The other windows of the user show the subscription (D6); never its address.
    this.live.me(auth.user.id);
    return { url: `${base}/api/calendar/${secret}.ics`, feed };
  }

  @Patch()
  async setScope(
    @Auth() auth: AuthContext,
    @Body({ schema: calendarFeedRequestSchema }) body: CalendarFeedRequest,
  ): Promise<CalendarFeedInfo> {
    const feed = await this.calendar.setScope(auth.user.id, body.scope);
    this.live.me(auth.user.id);
    return feed;
  }

  @Delete()
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Req() request: Request): Promise<void> {
    await this.calendar.remove(auth.user.id, clientOf(request));
    this.live.me(auth.user.id);
  }
}

/**
 * The feed itself, for Outlook and other calendar apps: no sign-in, the secret address is the
 * key. Unknown addresses, blocked accounts and accounts that must first change their password
 * or set up a second factor all get the same 404.
 */
@Public()
@Controller("calendar")
export class CalendarFeedFileController {
  constructor(
    private readonly calendar: CalendarService,
    private readonly system: SystemSettingsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get(":file")
  async file(
    @Param("file") file: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<string> {
    const secret = FEED_FILE.exec(file)?.[1];
    const text = secret
      ? await this.calendar.feed(secret, await appUrlOf(this.system, request, this.env))
      : null;
    if (text === null) throw new ApiError(404, "NOT_FOUND", "No such calendar");
    response.type("text/calendar; charset=utf-8").set({
      "Content-Disposition": 'inline; filename="hakerl.ics"',
      // The answer is private to whoever holds the address, and changes with every task.
      "Cache-Control": "private, no-cache",
      "X-Robots-Tag": "noindex, nofollow",
    });
    return text;
  }
}
