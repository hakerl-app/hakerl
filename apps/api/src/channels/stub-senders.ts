import { Logger } from "@nestjs/common";

import { Mailer, type PushOutcome, PushSender, TeamsSender } from "./senders.js";

// Senders that never reach the outside (DELIVERY_STUB=1): they act as if they had sent and
// write one line to the log, without content or address. Never in production.

const logger = new Logger("DeliveryStandIn");

export class StubMailer extends Mailer {
  send(): Promise<void> {
    logger.log("Stand-in: one e-mail not sent (DELIVERY_STUB=1)");
    return Promise.resolve();
  }
}

export class StubPushSender extends PushSender {
  send(): Promise<PushOutcome> {
    logger.log("Stand-in: one push message not sent (DELIVERY_STUB=1)");
    return Promise.resolve("sent");
  }
}

export class StubTeamsSender extends TeamsSender {
  post(): Promise<void> {
    logger.log("Stand-in: one Teams message not sent (DELIVERY_STUB=1)");
    return Promise.resolve();
  }
}
