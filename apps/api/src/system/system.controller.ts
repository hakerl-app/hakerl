import {
  type BackupInfo,
  languageOf,
  type MailTestResult,
  type SystemInfo,
  type UpdateAppSettingsRequest,
  updateAppSettingsSchema,
  type UpdateMailSettingsRequest,
  updateMailSettingsSchema,
  type UpdatePushSettingsRequest,
  updatePushSettingsSchema,
} from "@hakerl/shared";
import { Body, Controller, Delete, Get, HttpCode, Post, Put, Req } from "@nestjs/common";
import type { Request } from "express";

import { recordAudit } from "../audit/audit-entry.js";
import { Auth, type AuthContext, Roles } from "../auth/auth.decorators.js";
import { clientOf } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import { BackupService } from "./backup.service.js";
import { MailTestService } from "./mail-test.service.js";
import { SystemSettingsService } from "./system-settings.service.js";

/** Einstellungen → System (spec 8): for admins only. */
@Controller("system")
export class SystemController {
  constructor(
    private readonly system: SystemSettingsService,
    private readonly mailTest: MailTestService,
    private readonly backups: BackupService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * The audit log (I5) after a change of the system settings: which area, never a value (the
   * address of the mail server or its password stay out). Written once the change is stored.
   */
  private async logged(
    auth: AuthContext,
    request: Request,
    area: "app" | "mail" | "push" | "pushKeys",
    info: SystemInfo,
    details: Record<string, boolean> = {},
  ): Promise<SystemInfo> {
    await recordAudit(this.prisma, {
      kind: "SYSTEM_SETTINGS",
      actorId: auth.user.id,
      client: clientOf(request),
      details: { area, ...details },
    });
    return info;
  }

  @Roles("ADMIN")
  @Get()
  info(): Promise<SystemInfo> {
    return this.system.info();
  }

  /** What is known about the backups of the server (I11). */
  @Roles("ADMIN")
  @Get("backup")
  backup(): Promise<BackupInfo> {
    return this.backups.info();
  }

  @Roles("ADMIN")
  @Put("app")
  async setApp(
    @Auth() auth: AuthContext,
    @Body({ schema: updateAppSettingsSchema }) body: UpdateAppSettingsRequest,
    @Req() request: Request,
  ): Promise<SystemInfo> {
    return this.logged(auth, request, "app", await this.system.setApp(body));
  }

  @Roles("ADMIN")
  @Put("mail")
  async setMail(
    @Auth() auth: AuthContext,
    @Body({ schema: updateMailSettingsSchema }) body: UpdateMailSettingsRequest,
    @Req() request: Request,
  ): Promise<SystemInfo> {
    return this.logged(auth, request, "mail", await this.system.setMail(body));
  }

  @Roles("ADMIN")
  @Delete("mail")
  async removeMail(@Auth() auth: AuthContext, @Req() request: Request): Promise<SystemInfo> {
    return this.logged(auth, request, "mail", await this.system.removeMail(), { removed: true });
  }

  /** Switches push on or off (D5); the first time on makes the keys. */
  @Roles("ADMIN")
  @Put("push")
  async setPush(
    @Auth() auth: AuthContext,
    @Body({ schema: updatePushSettingsSchema }) body: UpdatePushSettingsRequest,
    @Req() request: Request,
  ): Promise<SystemInfo> {
    return this.logged(auth, request, "push", await this.system.setPush(body, auth.user.email), {
      ...(body.enabled === undefined ? {} : { enabled: body.enabled }),
    });
  }

  /** New keys for push: every device has to sign up again. */
  @Roles("ADMIN")
  @Post("push/keys")
  @HttpCode(200)
  async renewPushKeys(@Auth() auth: AuthContext, @Req() request: Request): Promise<SystemInfo> {
    return this.logged(auth, request, "pushKeys", await this.system.renewPushKeys());
  }

  /** Sends a test mail to the admin's own address, at most five a minute. */
  @Roles("ADMIN")
  @Post("mail/test")
  @HttpCode(200)
  async testMail(@Auth() auth: AuthContext): Promise<MailTestResult> {
    await this.mailTest.send(auth.user.email, auth.user.id, languageOf(auth.user.language));
    return { to: auth.user.email };
  }
}
