import { isTeamsWebhookUrl } from "@hakerl/shared";

import { SendFailure, TeamsSender } from "./senders.js";

const TIMEOUT_MS = 10_000;

/**
 * Posts cards to Teams workflows (D10). Only addresses at the hosts of Teams workflows are
 * reached; redirects are refused. The address never goes to the log.
 */
export class HttpTeamsSender extends TeamsSender {
  async post(webhookUrl: string, card: object): Promise<void> {
    if (!isTeamsWebhookUrl(webhookUrl)) throw new SendFailure("teams address refused", true);
    let response: Response;
    try {
      response = await fetch(webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(card),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const name = (error as Error | null)?.name;
      throw new SendFailure(name === "TimeoutError" ? "timeout" : "teams unreachable");
    }
    if (response.ok) return;
    // Too many, or the service is down: later again. Anything else will not get better.
    const again = response.status === 429 || response.status >= 500;
    throw new SendFailure(`teams ${String(response.status)}`, !again);
  }
}
