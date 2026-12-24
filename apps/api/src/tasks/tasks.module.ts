import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { NotificationEventsModule } from "../notifications/notification-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { BulkService } from "./bulk.service.js";
import { HistoryService } from "./history.service.js";
import { LabelsController } from "./labels.controller.js";
import { MergeService } from "./merge.service.js";
import { PlacementsController } from "./placements.controller.js";
import { PlacementsService } from "./placements.service.js";
import { RelationsController } from "./relations.controller.js";
import { RelationsService } from "./relations.service.js";
import { TasksController } from "./tasks.controller.js";
import { TasksService } from "./tasks.service.js";
import { TimeController } from "./time.controller.js";
import { TimeService } from "./time.service.js";
import { WebhookEventsModule } from "../webhooks/webhook-events.module.js";
import { RuleEventsModule } from "../automation/rule-events.module.js";

@Module({
  imports: [
    ProjectsModule,
    NotificationEventsModule,
    LiveEventsModule,
    WebhookEventsModule,
    RuleEventsModule,
  ],
  controllers: [
    TasksController,
    LabelsController,
    RelationsController,
    TimeController,
    PlacementsController,
  ],
  providers: [
    TasksService,
    MergeService,
    RelationsService,
    BulkService,
    HistoryService,
    TimeService,
    PlacementsService,
  ],
  exports: [TasksService, MergeService, HistoryService],
})
export class TasksModule {}
