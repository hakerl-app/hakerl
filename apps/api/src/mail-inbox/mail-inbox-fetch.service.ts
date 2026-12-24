import type { MailDropReason, MailInboxTestResult } from "@hakerl/shared";
import { Injectable, Logger } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { type MailRun, MailInboxSettingsService } from "./mail-inbox-settings.service.js";
import { MailIntakeService } from "./mail-intake.service.js";
import { Mailbox } from "./mailbox.js";

/** The most mails one fetch reads; the rest wait for the next minute. */
export const MAILS_PER_RUN = 50;
/** How many tests of the connection one admin may start within a minute. */
export const MAILBOX_TESTS_PER_MINUTE = 5;

/** The words of the IMAP server, or of the network, for a failed attempt. */
export function imapFailure(error: unknown): string {
  if (error instanceof Error) {
    const { responseText, code } = error as Error & { responseText?: unknown; code?: unknown };
    if (typeof responseText === "string" && responseText) return responseText;
    if (typeof code === "string" && code && !error.message.includes(code)) {
      return `${error.message} (${code})`;
    }
    return error.message;
  }
  return String(error);
}

/**
 * Fetches the mailbox for tasks by e-mail (F6, spec 4.21): every minute, at most 50
 * mails, each handed to the intake and deleted afterwards. A mailbox that cannot be reached is
 * noted in the status; its mails wait.
 */
@Injectable()
export class MailInboxFetchService {
  private readonly logger = new Logger("MailInbox");
  /** When each admin last tested the connection. */
  private readonly recentTests = new Map<string, number[]>();
  /** A fetch is under way; a slow one must not meet the next one over the same mails. */
  private running = false;

  constructor(
    private readonly settings: MailInboxSettingsService,
    private readonly intake: MailIntakeService,
    private readonly mailbox: Mailbox,
  ) {}

  /** One fetch; null while no mailbox is switched on or another fetch is under way. */
  async run(now = new Date()): Promise<MailRun | null> {
    if (this.running) return null;
    this.running = true;
    try {
      return await this.fetch(now);
    } finally {
      this.running = false;
    }
  }

  private async fetch(now: Date): Promise<MailRun | null> {
    const [connection, options] = await Promise.all([
      this.settings.connection(true),
      this.settings.intake(),
    ]);
    if (!connection || !options) return null;
    let created = 0;
    const dropped: Partial<Record<MailDropReason, number>> = {};
    let failure: string | null = null;
    try {
      await this.mailbox.drain(connection, MAILS_PER_RUN, async (mail) => {
        const outcome = mail
          ? await this.intake.accept(mail, options, now)
          : ({ created: false, reason: "TOO_LARGE" } as const);
        if (outcome.created) created += 1;
        else dropped[outcome.reason] = (dropped[outcome.reason] ?? 0) + 1;
      });
    } catch (error) {
      failure = imapFailure(error);
      this.logger.warn(`The mailbox for tasks could not be fetched: ${failure}`);
    }
    const run: MailRun = { created, dropped };
    await this.settings.recordRun(run, now, failure);
    return run;
  }

  /**
   * "Verbindung prüfen": signs in and counts the mails, without touching them. Works also while
   * the fetching is switched off.
   * @param by the admin who asked, for the limit of five a minute
   */
  async test(by: string, now = Date.now()): Promise<MailInboxTestResult> {
    const lately = (this.recentTests.get(by) ?? []).filter((at) => now - at < 60_000);
    if (lately.length >= MAILBOX_TESTS_PER_MINUTE) {
      throw new ApiError(429, "MAIL_INBOX_TEST_RATE_LIMITED", "Too many tests within a minute");
    }
    this.recentTests.set(by, [...lately, now]);
    const connection = await this.settings.connection(false);
    if (!connection) {
      throw new ApiError(409, "MAIL_INBOX_NOT_SET_UP", "No mailbox for tasks is set up");
    }
    try {
      return { messages: await this.mailbox.count(connection) };
    } catch (error) {
      throw new ApiError(502, "MAIL_INBOX_TEST_FAILED", "The mailbox could not be reached", {
        reason: imapFailure(error).slice(0, 300),
      });
    }
  }
}
