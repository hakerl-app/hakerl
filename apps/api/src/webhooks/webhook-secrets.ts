import { Inject, Injectable } from "@nestjs/common";

import { SecretBox, SecretBoxError } from "../ai/secret-box.js";
import { ApiError } from "../common/api-error.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";

/** Separates the key of webhooks from other uses of APP_SECRET. */
const PURPOSE = "hakerl:webhook:v1";

/**
 * Seals and opens the address of a webhook and the secret of its signature (F5). Both stay
 * on the server: the address may carry a key of the receiver, the secret signs the events.
 */
@Injectable()
export class WebhookSecrets {
  private readonly box: SecretBox | null;

  constructor(@Inject(ENV) env: Env) {
    this.box = env.APP_SECRET ? new SecretBox(env.APP_SECRET, PURPOSE) : null;
  }

  seal(value: string): string {
    if (!this.box) {
      throw new ApiError(
        409,
        "WEBHOOK_SECRET_MISSING",
        "APP_SECRET is not set on the server; a webhook cannot be stored",
      );
    }
    return this.box.seal(value);
  }

  /** The value in the clear, or null when it cannot be read (APP_SECRET was changed). */
  open(sealed: string): string | null {
    try {
      if (!this.box) return null;
      return this.box.open(sealed);
    } catch (error) {
      if (error instanceof SecretBoxError) return null;
      throw error;
    }
  }
}
