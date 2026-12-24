import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { ViewsModule } from "../views/views.module.js";
import { MyDayController } from "./my-day.controller.js";
import { MyDayService } from "./my-day.service.js";

@Module({
  imports: [ProjectsModule, ViewsModule, LiveEventsModule],
  controllers: [MyDayController],
  providers: [MyDayService],
  exports: [MyDayService],
})
export class MyDayModule {}
