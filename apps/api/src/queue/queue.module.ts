import { Global, Module } from "@nestjs/common";

import { QueueService } from "./queue.service.js";

/** The background queue, available to every module. */
@Global()
@Module({
  providers: [QueueService],
  exports: [QueueService],
})
export class QueueModule {}
