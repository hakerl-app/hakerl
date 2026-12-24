import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { FieldsController } from "./fields.controller.js";
import { FieldsService } from "./fields.service.js";

@Module({
  imports: [ProjectsModule, LiveEventsModule],
  controllers: [FieldsController],
  providers: [FieldsService],
  exports: [FieldsService],
})
export class FieldsModule {}
