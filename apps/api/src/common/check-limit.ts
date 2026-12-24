import { ApiError } from "./api-error.js";

/** How often one admin may check a connection within a minute (I12). */
export const CHECKS_PER_MINUTE = 5;

/** Counts the checks of a connection per admin; the one too many is refused. */
export class CheckLimit {
  private readonly recent = new Map<string, number[]>();

  take(userId: string, now = Date.now()): void {
    const lately = (this.recent.get(userId) ?? []).filter((at) => now - at < 60_000);
    if (lately.length >= CHECKS_PER_MINUTE) {
      throw new ApiError(429, "CHECK_RATE_LIMITED", "Too many checks within a minute");
    }
    this.recent.set(userId, [...lately, now]);
  }
}
