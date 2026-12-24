import {
  type MailInboxInfo,
  type MailInboxTestResult,
  type UpdateMailInboxRequest,
  updateMailInboxSchema,
} from "@hakerl/shared";
import { Body, Controller, Delete, Get, HttpCode, Post, Put, Req } from "@nestjs/common";
import type { Request } from "express";

import { recordAudit } from "../audit/audit-entry.js";
import { Auth, type AuthContext, Roles, SessionOnly } from "../auth/auth.decorators.js";
import { clientOf } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { MailInboxFetchService } from "./mail-inbox-fetch.service.js";
import { MailInboxSettingsService } from "./mail-inbox-settings.service.js";

/**
 * Einstellungen → System, "Postfach für Aufgaben" (F6, spec 4.21): admins only, with a
 * session. The password of the mailbox never leaves the server.
 */
@SessionOnly()
@Roles("ADMIN")
@Controller("system/mail-inbox")
export class MailInboxController {
  constructor(
    private readonly settings: MailInboxSettingsService,
    private readonly fetch: MailInboxFetchService,
    private readonly prisma: PrismaService,
    private readonly live: LiveEventsService,
  ) {}

  private async logged(
    auth: AuthContext,
    request: Request,
    info: MailInboxInfo,
    details: Record<string, boolean>,
  ): Promise<MailInboxInfo> {
    await recordAudit(this.prisma, {
      kind: "SYSTEM_SETTINGS",
      actorId: auth.user.id,
      client: clientOf(request),
      details: { area: "mail-inbox", ...details },
    });
    // The other admins see the new state; everybody's own address comes from the mailbox.
    this.live.settings();
    return info;
  }

  @Get()
  info(): Promise<MailInboxInfo> {
    return this.settings.info();
  }

  @Put()
  async set(
    @Auth() auth: AuthContext,
    @Body({ schema: updateMailInboxSchema }) body: UpdateMailInboxRequest,
    @Req() request: Request,
  ): Promise<MailInboxInfo> {
    return this.logged(auth, request, await this.settings.set(body), {
      enabled: body.enabled,
      password: body.password !== undefined,
    });
  }

  @Delete()
  async remove(@Auth() auth: AuthContext, @Req() request: Request): Promise<MailInboxInfo> {
    return this.logged(auth, request, await this.settings.remove(), { removed: true });
  }

  /** Signs in and counts the mails, at most five times a minute. */
  @Post("test")
  @HttpCode(200)
  test(@Auth() auth: AuthContext): Promise<MailInboxTestResult> {
    return this.fetch.test(auth.user.id);
  }
}
