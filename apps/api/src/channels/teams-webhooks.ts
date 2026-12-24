import { Inject, Injectable } from "@nestjs/common";

import { SecretBox, SecretBoxError } from "../ai/secret-box.js";
import { ApiError } from "../common/api-error.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";

/** Separates the key of the webhook addresses from other uses of APP_SECRET. */
const PURPOSE = "hakerl:teams-webhook:v1";

/**
 * Seals and opens the address of the Teams workflow of a project (D10). Whoever has the
 * address can post into the channel: it is stored sealed and never leaves the server.
 */
@Injectable()
export class TeamsWebhooks {
  private readonly box: SecretBox | null;

  constructor(@Inject(ENV) env: Env) {
    this.box = env.APP_SECRET ? new SecretBox(env.APP_SECRET, PURPOSE) : null;
  }

  seal(url: string): string {
    if (!this.box) {
      throw new ApiError(
        409,
        "TEAMS_SECRET_MISSING",
        "APP_SECRET is not set on the server; the address cannot be stored",
      );
    }
    return this.box.seal(url);
  }

  /** The address in the clear, or null when it cannot be read (APP_SECRET was changed). */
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
