import { Module } from "@nestjs/common";

import { AttachmentsModule } from "../attachments/attachments.module.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { LiveHubModule } from "../live/live-hub.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { AccountDeletionController } from "./account-deletion.controller.js";
import { AccountDeletionService } from "./account-deletion.service.js";
import { DataExportController } from "./data-export.controller.js";
import { DataExportService } from "./data-export.service.js";

/** Privacy (I6): the information about a user's data and the deletion of an account. */
@Module({
  imports: [ProjectsModule, AttachmentsModule, LiveEventsModule, LiveHubModule],
  controllers: [DataExportController, AccountDeletionController],
  providers: [DataExportService, AccountDeletionService],
  exports: [DataExportService],
})
export class PrivacyModule {}
