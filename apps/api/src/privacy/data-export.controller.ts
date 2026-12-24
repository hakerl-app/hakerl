import { dateInZone } from "@hakerl/shared";
import { Controller, Get, Req, Res, UseGuards } from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { Request, Response } from "express";

import { Auth, type AuthContext, SessionOnly } from "../auth/auth.decorators.js";
import { ApiError } from "../common/api-error.js";
import { clientOf } from "../common/client-info.js";
import { DataExportService } from "./data-export.service.js";

/**
 * The information about the own data (I6): GET /api/me/data-export, a JSON file to keep. Only
 * with a session, never with an access token: it holds sessions and settings. At most as
 * often as signing in, because it reads everything about the user.
 */
@SessionOnly()
@Controller("me")
export class DataExportController {
  constructor(private readonly exports: DataExportService) {}

  @UseGuards(ThrottlerGuard)
  @Get("data-export")
  async download(
    @Auth() auth: AuthContext,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const data = await this.exports.export(auth.user.id, "app", clientOf(request));
    if (!data) throw new ApiError(404, "NOT_FOUND", "No such account");
    const today = dateInZone(new Date(data.exportedAt), auth.user.timezone);
    response
      .status(200)
      .set({
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="hakerl-auskunft-${today}.json"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      })
      .send(JSON.stringify(data, null, 2));
  }
}
