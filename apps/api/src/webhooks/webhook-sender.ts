import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";

import { Logger } from "@nestjs/common";

import { SendFailure } from "../channels/senders.js";
import { isInternalAddress } from "./address-guard.js";

const TIMEOUT_MS = 10_000;
/** What is read of an answer at most; the rest is dropped. */
const ANSWER_BYTES = 4096;

export interface WebhookRequest {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/**
 * Where a webhook may send to (F5): HTTPS on port 443 to an address on the internet. A host
 * the admin names under Einstellungen → System may also be reached in the own network, over
 * HTTP and on any port. Throws a final SendFailure for anything else.
 *
 * @returns the address, and whether it may lie in the own network
 */
export function checkTarget(
  address: string,
  internalHosts: readonly string[],
): { url: URL; internal: boolean } {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new SendFailure("address invalid", true);
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const internal = internalHosts.some((entry) => entry.toLowerCase() === host);
  if (url.username !== "" || url.password !== "") {
    throw new SendFailure("address with credentials", true);
  }
  if (url.protocol !== "https:" && !(internal && url.protocol === "http:")) {
    throw new SendFailure("only https", true);
  }
  if (!internal && url.port !== "" && url.port !== "443") {
    throw new SendFailure("only port 443", true);
  }
  if (!internal && (isIP(host) !== 0 ? isInternalAddress(host) : host === "localhost")) {
    throw new SendFailure("address in the own network", true);
  }
  return { url, internal };
}

/**
 * Resolves a name like the operating system does, and refuses it when any of its addresses lies
 * in the own network: so a name cannot point a webhook inward, and the address that is checked
 * is the one connected to (no second resolution in between).
 */
export const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { all: true, family: options.family ?? 0 }, (error, addresses) => {
    if (error) {
      callback(error, "", 0);
      return;
    }
    const found = addresses;
    if (found.length === 0 || found.some((entry) => isInternalAddress(entry.address))) {
      callback(
        Object.assign(new Error("address in the own network"), { code: "WEBHOOK_INTERNAL" }),
        "",
        0,
      );
      return;
    }
    if (options.all) {
      (callback as unknown as (error: null, addresses: LookupAddress[]) => void)(null, found);
      return;
    }
    const [first] = found;
    if (!first) return;
    callback(null, first.address, first.family);
  });
};

export abstract class WebhookSender {
  /**
   * Posts one event to a webhook. Throws a SendFailure with a reason that names no address
   * and no content; `final` when trying again cannot help.
   *
   * @param internalHosts the hosts in the own network the admin allows
   */
  abstract post(request: WebhookRequest, internalHosts: readonly string[]): Promise<void>;
}

/** The real sender: node:https with the guarded resolution, no redirects, 10 seconds. */
export class HttpWebhookSender extends WebhookSender {
  post(request: WebhookRequest, internalHosts: readonly string[]): Promise<void> {
    let target: ReturnType<typeof checkTarget>;
    try {
      target = checkTarget(request.url, internalHosts);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    const { url, internal } = target;
    const client = url.protocol === "https:" ? https : http;
    const body = Buffer.from(request.body, "utf8");
    return new Promise<void>((resolve, reject) => {
      const outgoing = client.request(
        url,
        {
          method: "POST",
          headers: {
            ...request.headers,
            "content-type": "application/json",
            "content-length": String(body.length),
            "user-agent": "Hakerl-Webhook/1",
          },
          // A new connection each time: a pooled one would skip the check of the address.
          agent: false,
          ...(internal ? {} : { lookup: guardedLookup }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
        (answer) => {
          let read = 0;
          answer.on("data", (chunk: Buffer) => {
            read += chunk.length;
            if (read > ANSWER_BYTES) answer.destroy();
          });
          answer.on("error", () => undefined);
          answer.on("close", () => {
            const status = answer.statusCode ?? 0;
            if (status >= 200 && status < 300) {
              resolve();
              return;
            }
            // A redirect is not followed. Too many, a timeout of the other side or a server
            // error: later again. Anything else will not get better by itself.
            const again = status === 408 || status === 429 || status >= 500;
            reject(new SendFailure(`webhook ${String(status)}`, !again));
          });
        },
      );
      outgoing.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "WEBHOOK_INTERNAL") {
          reject(new SendFailure("address in the own network", true));
        } else if (error.name === "TimeoutError" || error.name === "AbortError") {
          reject(new SendFailure("timeout"));
        } else if (error.code === "ENOTFOUND") {
          reject(new SendFailure("name not found"));
        } else {
          reject(new SendFailure("webhook unreachable"));
        }
      });
      outgoing.end(body);
    });
  }
}

/**
 * The stand-in (tests, DELIVERY_STUB=1): checks the address like the real sender, keeps what
 * it would have sent and sends nothing. Tests can make it fail.
 */
export class StubWebhookSender extends WebhookSender {
  private readonly logger = new Logger("DeliveryStandIn");
  readonly sent: WebhookRequest[] = [];
  /** The next posts fail with this, while it is set. */
  failWith: SendFailure | null = null;

  post(request: WebhookRequest, internalHosts: readonly string[]): Promise<void> {
    try {
      checkTarget(request.url, internalHosts);
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    if (this.failWith) return Promise.reject(this.failWith);
    this.sent.push(request);
    this.logger.log("Stand-in: one webhook event not sent (DELIVERY_STUB=1)");
    return Promise.resolve();
  }
}
