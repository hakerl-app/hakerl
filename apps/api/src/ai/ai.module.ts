import { Module } from "@nestjs/common";

import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { NotificationEventsModule } from "../notifications/notification-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { ViewsModule } from "../views/views.module.js";
import { AiCheckService } from "./ai-check.service.js";
import { AiBudgetService } from "./ai-budget.service.js";
import { AiClient } from "./ai-client.js";
import { AiController } from "./ai.controller.js";
import { AiFunctionsService } from "./ai-functions.service.js";
import { AiService } from "./ai.service.js";
import { AiSettingsService } from "./ai-settings.service.js";
import { AiUsageService } from "./ai-usage.service.js";
import { AnthropicAiClient } from "./anthropic-ai-client.js";
import { HandoverService } from "./handover.service.js";
import { StubAiClient } from "./stub-ai-client.js";

/**
 * The AI (K1 to K8): settings, the gate with budget and limits, the log of calls, and the
 * functions. The model is reached through AiClient: the Anthropic SDK, or with AI_STUB=1 a
 * stand-in that calls nobody (never in production).
 */
@Module({
  imports: [ProjectsModule, TasksModule, ViewsModule, NotificationEventsModule, LiveEventsModule],
  controllers: [AiController],
  providers: [
    AiSettingsService,
    AiBudgetService,
    AiService,
    AiFunctionsService,
    AiUsageService,
    AiCheckService,
    HandoverService,
    {
      provide: AiClient,
      inject: [ENV],
      useFactory: (env: Env): AiClient =>
        env.AI_STUB === "1" ? new StubAiClient() : new AnthropicAiClient(),
    },
  ],
  exports: [AiSettingsService],
})
export class AiModule {}
