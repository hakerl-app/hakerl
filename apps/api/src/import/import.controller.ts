import {
  type ImportPreview,
  type ImportQuery,
  importQuerySchema,
  type ProjectInfo,
} from "@hakerl/shared";
import { Controller, HttpCode, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ThrottlerGuard } from "@nestjs/throttler";
import type { Request } from "express";
import type { z } from "zod";

import { Auth, type AuthContext, SessionOnly } from "../auth/auth.decorators.js";
import { ApiError } from "../common/api-error.js";
import { clientOf } from "../common/client-info.js";
import { ImportService } from "./import.service.js";

type Query_ = z.output<typeof importQuerySchema>;

/**
 * Import of a project from a file (F3). The file is the body of the request, as
 * application/octet-stream like an attachment, never JSON: the JSON parser of the API takes
 * only small bodies, and a Trello board is not a request. Only with a session, at most as
 * often as signing in: each call reads up to 10 MB.
 */
@SessionOnly()
@Controller("import")
export class ImportController {
  constructor(private readonly imports: ImportService) {}

  private async planOf(auth: AuthContext, query: Query_, request: Request) {
    if (!request.is("application/octet-stream")) {
      throw new ApiError(415, "IMPORT_REFUSED", "Send the file as application/octet-stream", {
        reason: "WRONG_TYPE",
      });
    }
    const length = Number(request.headers["content-length"]);
    const data = await this.imports.readBody(request, Number.isFinite(length) ? length : undefined);
    return this.imports.plan(query.source, data, query.file ?? "", auth.user);
  }

  /** What the file would bring; makes nothing. */
  @UseGuards(ThrottlerGuard)
  @Post("preview")
  @HttpCode(200)
  async preview(
    @Auth() auth: AuthContext,
    @Query({ schema: importQuerySchema }) query: ImportQuery,
    @Req() request: Request,
  ): Promise<ImportPreview> {
    const parsed = query as Query_;
    return this.imports.preview(
      auth.user,
      await this.planOf(auth, parsed, request),
      parsed.visibility,
    );
  }

  /** Makes the new project from the same file. */
  @UseGuards(ThrottlerGuard)
  @Post()
  async create(
    @Auth() auth: AuthContext,
    @Query({ schema: importQuerySchema }) query: ImportQuery,
    @Req() request: Request,
  ): Promise<ProjectInfo> {
    const parsed = query as Query_;
    const plan = await this.planOf(auth, parsed, request);
    return this.imports.run(
      auth.user,
      plan,
      parsed.name ?? plan.name,
      parsed.visibility,
      clientOf(request),
    );
  }
}
