import { Module } from "@nestjs/common";

import { LiveHub } from "./live-hub.js";

/** The open live connections (D6). No imports: every module that ends sessions may use it. */
@Module({ providers: [LiveHub], exports: [LiveHub] })
export class LiveHubModule {}
