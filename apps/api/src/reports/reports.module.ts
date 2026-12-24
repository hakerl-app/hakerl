import { Module } from "@nestjs/common";

import { ChannelsModule } from "../channels/channels.module.js";
import { CustomersModule } from "../customers/customers.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { SystemSettingsModule } from "../system/system-settings.module.js";
import { ViewsModule } from "../views/views.module.js";
import { CustomerReportService } from "./customer-report.service.js";
import { ReportsController } from "./reports.controller.js";
import { TimeReportService } from "./time-report.service.js";
import { WeekMailService } from "./week-mail.service.js";
import { WeekReportService } from "./week-report.service.js";
import { WorkloadService } from "./workload.service.js";

/** Reports: time (A19), customers (C17), workload (C18) and the week (D12). */
@Module({
  imports: [ChannelsModule, CustomersModule, ProjectsModule, SystemSettingsModule, ViewsModule],
  controllers: [ReportsController],
  providers: [
    TimeReportService,
    CustomerReportService,
    WorkloadService,
    WeekReportService,
    WeekMailService,
  ],
})
export class ReportsModule {}
