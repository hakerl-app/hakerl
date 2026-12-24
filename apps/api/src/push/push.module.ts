import { Module } from "@nestjs/common";

import { SystemSettingsModule } from "../system/system-settings.module.js";
import { PushController } from "./push.controller.js";

/** The devices that take push messages (D5). */
@Module({ imports: [SystemSettingsModule], controllers: [PushController] })
export class PushModule {}
