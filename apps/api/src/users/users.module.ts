import { Module } from "@nestjs/common";

import { ChannelsModule } from "../channels/channels.module.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { LiveHubModule } from "../live/live-hub.module.js";
import { SystemSettingsModule } from "../system/system-settings.module.js";
import { AccessMailService } from "./access-mail.service.js";
import { DirectoryController } from "./directory.controller.js";
import { ProfileController } from "./profile.controller.js";
import { UsersController } from "./users.controller.js";
import { UsersService } from "./users.service.js";

@Module({
  imports: [LiveHubModule, LiveEventsModule, ChannelsModule, SystemSettingsModule],
  controllers: [UsersController, ProfileController, DirectoryController],
  providers: [UsersService, AccessMailService],
  exports: [UsersService],
})
export class UsersModule {}
