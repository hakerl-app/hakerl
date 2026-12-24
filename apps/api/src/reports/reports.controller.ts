import {
  type CustomerOverview,
  type CustomerPage,
  languageOf,
  type TimeExportQuery,
  timeExportQuerySchema,
  type TimeReport,
  type TimeReportQuery,
  timeReportQuerySchema,
  type ViewTask,
  type WeekReport,
  type WeekReportQuery,
  weekReportQuerySchema,
  type Workload,
  type WorkloadTasksQuery,
  workloadTasksQuerySchema,
} from "@hakerl/shared";
import { Controller, Get, Param, ParseUUIDPipe, Query, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";

import { recordAudit } from "../audit/audit-entry.js";
import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { clientOf } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import { CustomerReportService } from "./customer-report.service.js";
import { timeFileName, TimeReportService } from "./time-report.service.js";
import { WeekReportService } from "./week-report.service.js";
import { WorkloadService } from "./workload.service.js";

/** Reports over everything the signed-in user can read (A19, C17, C18, D12). */
@Controller("reports")
export class ReportsController {
  constructor(
    private readonly time: TimeReportService,
    private readonly customers: CustomerReportService,
    private readonly workload: WorkloadService,
    private readonly week: WeekReportService,
    private readonly prisma: PrismaService,
  ) {}

  @Get("customers")
  customerList(@Auth() auth: AuthContext): Promise<CustomerOverview[]> {
    return this.customers.list(auth.user);
  }

  @Get("customers/:id")
  customerPage(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<CustomerPage> {
    return this.customers.page(auth.user, id);
  }

  @Get("workload")
  workloadTable(@Auth() auth: AuthContext): Promise<Workload> {
    return this.workload.table(auth.user);
  }

  @Get("workload/tasks")
  workloadTasks(
    @Auth() auth: AuthContext,
    @Query({ schema: workloadTasksQuerySchema }) query: WorkloadTasksQuery,
  ): Promise<ViewTask[]> {
    return this.workload.cell(auth.user, query);
  }

  @Get("week")
  weekReport(
    @Auth() auth: AuthContext,
    @Query({ schema: weekReportQuerySchema }) query: WeekReportQuery,
  ): Promise<WeekReport> {
    return this.week.report(auth.user, query);
  }

  @Get("time")
  timeReport(
    @Auth() auth: AuthContext,
    @Query({ schema: timeReportQuerySchema }) query: TimeReportQuery,
  ): Promise<TimeReport> {
    return this.time.report(auth.user.id, query);
  }

  /** The entries behind the report as a file, never cached; the audit log keeps who took it. */
  @Get("time/export")
  async timeExport(
    @Auth() auth: AuthContext,
    @Query({ schema: timeExportQuerySchema }) query: TimeExportQuery,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const language = languageOf(auth.user.language);
    const text = await this.time.csv(auth.user.id, query, language);
    await recordAudit(this.prisma, {
      kind: "EXPORT_DOWNLOADED",
      actorId: auth.user.id,
      targetUserId: auth.user.id,
      projectId: null,
      client: clientOf(request),
      details: { format: "csv", scope: "time" },
    });
    response.status(200).set({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${timeFileName(query, new Date(), auth.user.timezone, language)}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.send(text);
  }
}
