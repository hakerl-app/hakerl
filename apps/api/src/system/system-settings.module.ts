import { Module } from "@nestjs/common";

import { SystemSettingsService } from "./system-settings.service.js";

/** The stored system settings alone, for the mail sender and the page "System". */
@Module({ providers: [SystemSettingsService], exports: [SystemSettingsService] })
export class SystemSettingsModule {}
