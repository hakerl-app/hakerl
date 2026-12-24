import { isPushServiceUrl } from "@hakerl/shared";
import { sendNotification, WebPushError } from "web-push";

import { ApiError } from "../common/api-error.js";
import type { SystemSettingsService } from "../system/system-settings.service.js";
import {
  ChannelNotSetUpError,
  type PushMessage,
  type PushOutcome,
  PushSender,
  type PushTarget,
  SendFailure,
} from "./senders.js";

/** A message waits at the push service for a day at most. */
const TTL_SECONDS = 86_400;
const TIMEOUT_MS = 10_000;

/** A reason without content or address: the status of the push service or the failure. */
function reasonOf(error: unknown): string {
  if (error instanceof WebPushError) return `push ${String(error.statusCode)}`;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Z_]{2,40}$/.test(code) ? code : "send failed";
}

/**
 * Sends push messages (D5) with the keys made under Einstellungen → System, encrypted for the
 * device (RFC 8291). The keys are read for every message. Only addresses at the known push
 * services are reached; redirects are not followed.
 */
export class WebPushSender extends PushSender {
  constructor(private readonly system: SystemSettingsService) {
    super();
  }

  async send(target: PushTarget, message: PushMessage): Promise<PushOutcome> {
    // Checked when the device signed up; once more, so that nothing else is ever reached.
    if (!isPushServiceUrl(target.endpoint)) return "gone";
    let keys;
    try {
      keys = await this.system.pushKeys();
    } catch (error) {
      if (error instanceof ApiError) throw new SendFailure("key unreadable");
      throw error;
    }
    if (!keys) throw new ChannelNotSetUpError("PUSH");
    try {
      await sendNotification(
        { endpoint: target.endpoint, keys: { p256dh: target.keys.p256dh, auth: target.keys.auth } },
        JSON.stringify(message),
        {
          TTL: TTL_SECONDS,
          timeout: TIMEOUT_MS,
          vapidDetails: {
            subject: keys.subject,
            publicKey: keys.publicKey,
            privateKey: keys.privateKey,
          },
        },
      );
      return "sent";
    } catch (error) {
      // The device signed off at its push service: its sign-up is of no use any more.
      if (error instanceof WebPushError && (error.statusCode === 404 || error.statusCode === 410)) {
        return "gone";
      }
      throw new SendFailure(reasonOf(error));
    }
  }
}
