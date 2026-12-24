import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { FoldersController } from "./folders.controller.js";
import { FoldersService } from "./folders.service.js";

@Module({
  imports: [ProjectsModule, LiveEventsModule],
  controllers: [FoldersController],
  providers: [FoldersService],
})
export class FoldersModule {}
