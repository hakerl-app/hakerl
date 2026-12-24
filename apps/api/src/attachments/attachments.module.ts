import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { AttachmentsController } from "./attachments.controller.js";
import { AttachmentsService } from "./attachments.service.js";
import { AttachmentsStorage } from "./attachments.storage.js";
import { AttachmentsSweep } from "./attachments.sweep.js";

@Module({
  imports: [TasksModule, LiveEventsModule],
  controllers: [AttachmentsController],
  providers: [AttachmentsService, AttachmentsStorage, AttachmentsSweep],
  exports: [AttachmentsService, AttachmentsStorage],
})
export class AttachmentsModule {}
