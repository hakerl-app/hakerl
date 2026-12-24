import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { SystemSettingsModule } from "../system/system-settings.module.js";
import { CalendarFeedController, CalendarFeedFileController } from "./calendar.controller.js";
import { CalendarService } from "./calendar.service.js";

/** The calendar subscription (F4). */
@Module({
  imports: [AuthModule, ProjectsModule, SystemSettingsModule, LiveEventsModule],
  controllers: [CalendarFeedController, CalendarFeedFileController],
  providers: [CalendarService],
})
export class CalendarModule {}
