import { Module } from "@nestjs/common";

import { ProjectsModule } from "../projects/projects.module.js";
import { ExportController } from "./export.controller.js";
import { ExportService } from "./export.service.js";

/** Export as CSV and JSON (F1). */
@Module({
  imports: [ProjectsModule],
  controllers: [ExportController],
  providers: [ExportService],
})
export class ExportModule {}
