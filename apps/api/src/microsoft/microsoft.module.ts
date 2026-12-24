import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { PasskeysModule } from "../passkeys/passkeys.module.js";
import { SystemSettingsModule } from "../system/system-settings.module.js";
import { MicrosoftLoginService } from "./microsoft-login.service.js";
import { MicrosoftOidc } from "./microsoft-oidc.js";
import { MicrosoftController } from "./microsoft.controller.js";
import { MicrosoftSettingsService } from "./microsoft-settings.service.js";

/** Signing in with a Microsoft account (F2, spec 4.21). */
@Module({
  imports: [AuthModule, LiveEventsModule, PasskeysModule, SystemSettingsModule],
  controllers: [MicrosoftController],
  providers: [MicrosoftSettingsService, MicrosoftLoginService, MicrosoftOidc],
  exports: [MicrosoftSettingsService],
})
export class MicrosoftModule {}
