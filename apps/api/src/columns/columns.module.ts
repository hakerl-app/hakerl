import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { ColumnsController } from "./columns.controller.js";
import { ColumnsService } from "./columns.service.js";

@Module({
  imports: [ProjectsModule, LiveEventsModule],
  controllers: [ColumnsController],
  providers: [ColumnsService],
})
export class ColumnsModule {}
