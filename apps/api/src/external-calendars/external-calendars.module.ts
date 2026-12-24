import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { CalendarFetcher, HttpCalendarFetcher, StubCalendarFetcher } from "./calendar-fetcher.js";
import { ExternalCalendarsController } from "./external-calendars.controller.js";
import { ExternalCalendarsService } from "./external-calendars.service.js";

/** Calendars of other programs in "Mein Tag" (F8). */
@Module({
  imports: [AuthModule, LiveEventsModule],
  controllers: [ExternalCalendarsController],
  providers: [
    ExternalCalendarsService,
    {
      provide: CalendarFetcher,
      inject: [ENV],
      // DELIVERY_STUB=1: a stand-in that calls nobody (tests, trying Hakerl out).
      useFactory: (env: Env): CalendarFetcher =>
        env.DELIVERY_STUB === "1" ? new StubCalendarFetcher() : new HttpCalendarFetcher(),
    },
  ],
})
export class ExternalCalendarsModule {}
