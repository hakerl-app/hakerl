import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { SystemSettingsModule } from "../system/system-settings.module.js";
import { PasskeysController } from "./passkeys.controller.js";
import { PasskeysService } from "./passkeys.service.js";

/** Signing in with a passkey (I13). */
@Module({
  imports: [AuthModule, SystemSettingsModule, LiveEventsModule],
  controllers: [PasskeysController],
  providers: [PasskeysService],
  exports: [PasskeysService],
})
export class PasskeysModule {}
