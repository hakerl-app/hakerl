import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { LiveHubModule } from "./live-hub.module.js";
import { LiveGateway } from "./live.gateway.js";

/** Real time (D6): the live connection at /api/live. */
@Module({ imports: [AuthModule, LiveHubModule], providers: [LiveGateway] })
export class LiveModule {}
