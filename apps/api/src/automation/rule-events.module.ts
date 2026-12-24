import { Module } from "@nestjs/common";

import { RuleEvents } from "./rule-events.js";

/**
 * What notes the runs of rules (E3) for the history. Depends on nothing but the database and
 * the queue, so that the tasks module can import it.
 */
@Module({
  providers: [RuleEvents],
  exports: [RuleEvents],
})
export class RuleEventsModule {}
