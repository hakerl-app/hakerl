import { type StartUpdateRequest, startUpdateSchema, type UpdateInfo } from "@hakerl/shared";
import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { Request } from "express";

import { recordAudit } from "../audit/audit-entry.js";
import { Auth, type AuthContext, Roles } from "../auth/auth.decorators.js";
import { clientOf } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import { UpdateService } from "./update.service.js";

/** Einstellungen → System, "Version" (I10): for admins only. */
@Controller("system/update")
export class UpdateController {
  constructor(
    private readonly updates: UpdateService,
    private readonly prisma: PrismaService,
  ) {}

  @Roles("ADMIN")
  @Get()
  info(): Promise<UpdateInfo> {
    return this.updates.info();
  }

  @Roles("ADMIN")
  @Post("check")
  @HttpCode(200)
  check(): Promise<UpdateInfo> {
    return this.updates.check();
  }

  /** Asks for the password again, so it is rate-limited like signing in. */
  @Roles("ADMIN")
  @UseGuards(ThrottlerGuard)
  @Post()
  @HttpCode(200)
  async start(
    @Auth() auth: AuthContext,
    @Body({ schema: startUpdateSchema }) body: StartUpdateRequest,
    @Req() request: Request,
  ): Promise<UpdateInfo> {
    const info = await this.updates.start(auth.user, body);
    await recordAudit(this.prisma, {
      kind: "SYSTEM_SETTINGS",
      actorId: auth.user.id,
      client: clientOf(request),
      details: { area: "update", version: body.version },
    });
    return info;
  }
}
