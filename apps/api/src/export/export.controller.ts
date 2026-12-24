import { dateInZone, EXPORT_FORMATS, type ExportFormat, languageOf } from "@hakerl/shared";
import { Controller, Get, Param, ParseUUIDPipe, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";

import { recordAudit } from "../audit/audit-entry.js";
import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { ApiError } from "../common/api-error.js";
import { clientOf } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import { ExportService } from "./export.service.js";

/**
 * Export (F1): GET /api/export for everything the signed-in user can read, GET
 * /api/projects/:id/export for one project they can read. `format` is "csv" or "json". The
 * answer is a file to keep, never cached.
 */
@Controller()
export class ExportController {
  constructor(
    private readonly exports: ExportService,
    private readonly prisma: PrismaService,
  ) {}

  @Get("export")
  async all(
    @Auth() auth: AuthContext,
    @Query("format") format: unknown,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const wanted = formatOf(format);
    const file = await this.exports.collect(auth.user);
    await this.logged(auth, request, wanted, null);
    this.send(response, auth, "export", wanted, file);
  }

  @Get("projects/:id/export")
  async project(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("format") format: unknown,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const wanted = formatOf(format);
    const file = await this.exports.collect(auth.user, id);
    await this.logged(auth, request, wanted, id);
    this.send(response, auth, file.projects[0]?.name ?? "project", wanted, file);
  }

  /** The audit log (I5): who took a copy of which data, and in which form. */
  private async logged(
    auth: AuthContext,
    request: Request,
    format: ExportFormat,
    projectId: string | null,
  ): Promise<void> {
    await recordAudit(this.prisma, {
      kind: "EXPORT_DOWNLOADED",
      actorId: auth.user.id,
      targetUserId: auth.user.id,
      projectId,
      client: clientOf(request),
      details: { format, scope: projectId === null ? "all" : "project" },
    });
  }

  private send(
    response: Response,
    auth: AuthContext,
    name: string,
    format: ExportFormat,
    file: Awaited<ReturnType<ExportService["collect"]>>,
  ): void {
    const today = dateInZone(new Date(file.exportedAt), auth.user.timezone);
    const fileName = `hakerl-${slug(name)}-${today}.${format}`;
    response.status(200).set({
      "Content-Type":
        format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      // The name is plain ASCII by now; the browser saves the answer instead of showing it.
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.send(
      format === "csv"
        ? this.exports.csv(file, auth.user.timezone, languageOf(auth.user.language))
        : JSON.stringify(file, null, 2),
    );
  }
}

function formatOf(value: unknown): ExportFormat {
  const format = EXPORT_FORMATS.find((entry) => entry === value);
  if (!format) throw new ApiError(400, "INVALID_INPUT", 'format must be "csv" or "json"');
  return format;
}

/** A name as part of a file name: letters and digits, the rest as hyphens. */
function slug(name: string): string {
  const plain = name
    .toLowerCase()
    .replaceAll("ä", "ae")
    .replaceAll("ö", "oe")
    .replaceAll("ü", "ue")
    .replaceAll("ß", "ss")
    .normalize("NFKD")
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 60);
  return plain === "" ? "projekt" : plain;
}
