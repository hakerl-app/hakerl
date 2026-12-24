import { Module } from "@nestjs/common";

import { LiveEventsService } from "./live-events.service.js";
import { LiveHubModule } from "./live-hub.module.js";

/**
 * The live events (D6). Nothing but the hub of connections: every feature module can import
 * it without a cycle (PrismaService is global).
 */
@Module({ imports: [LiveHubModule], providers: [LiveEventsService], exports: [LiveEventsService] })
export class LiveEventsModule {}
