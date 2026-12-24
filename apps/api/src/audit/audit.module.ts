import { Module } from "@nestjs/common";

import { ProjectsModule } from "../projects/projects.module.js";
import { AuditCleanup } from "./audit.cleanup.js";
import { AuditController } from "./audit.controller.js";
import { AuditService } from "./audit.service.js";

/** The audit log (I5): reading for admins and the nightly clean-up. Writers use audit-entry. */
@Module({
  imports: [ProjectsModule],
  controllers: [AuditController],
  providers: [AuditService, AuditCleanup],
})
export class AuditModule {}
