import { DEFAULT_LANGUAGE, type Language } from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ChannelNotSetUpError, Mailer, SendFailure } from "../channels/senders.js";
import { ApiError } from "../common/api-error.js";
import { SystemSettingsService } from "./system-settings.service.js";

/** How many test mails one admin may send within a minute. */
export const MAIL_TESTS_PER_MINUTE = 5;

/** The words of the test mail in both languages (J8); `where` is the address, or nothing. */
const WORDS: Record<Language, { subject: string; text: (where: string | null) => string }> = {
  de: {
    subject: "Hakerl: Test-E-Mail",
    text: (where) =>
      `Diese E-Mail kommt von Hakerl${where ? ` unter ${where}` : ""}. Der E-Mail-Server ist richtig eingerichtet.`,
  },
  en: {
    subject: "Hakerl: test e-mail",
    text: (where) =>
      `This e-mail comes from Hakerl${where ? ` at ${where}` : ""}. The mail server is set up correctly.`,
  },
};

/**
 * "Test-E-Mail an mich senden" and the command `mail:test`: one mail through the mail server
 * that is set up, with the result in words.
 */
@Injectable()
export class MailTestService {
  /** When each admin sent their last test mails. */
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly mailer: Mailer,
    private readonly system: SystemSettingsService,
  ) {}

  /**
   * Sends the test mail to this address.
   * @param by the admin who asked, for the limit; none from the command line
   */
  async send(
    to: string,
    by: string | null = null,
    language: Language = DEFAULT_LANGUAGE,
    now = Date.now(),
  ): Promise<void> {
    if (by !== null) {
      const lately = (this.recent.get(by) ?? []).filter((at) => now - at < 60_000);
      if (lately.length >= MAIL_TESTS_PER_MINUTE) {
        throw new ApiError(429, "MAIL_TEST_RATE_LIMITED", "Too many test mails within a minute");
      }
      this.recent.set(by, [...lately, now]);
    }
    // A password that cannot be read is said as such (409), before anything is sent.
    if ((await this.system.mailTransport()) === null) {
      throw new ApiError(409, "MAIL_NOT_SET_UP", "No mail server is set up");
    }
    const publicUrl = await this.system.publicUrl();
    const words = WORDS[language];
    const text = words.text(publicUrl);
    try {
      await this.mailer.send({
        to,
        subject: words.subject,
        text,
        html: `<p>${text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</p>`,
      });
    } catch (error) {
      if (error instanceof ChannelNotSetUpError) {
        throw new ApiError(409, "MAIL_NOT_SET_UP", "No mail server is set up");
      }
      const reason = error instanceof SendFailure ? error.reason : "send failed";
      throw new ApiError(502, "MAIL_TEST_FAILED", "The test mail did not go out", { reason });
    }
  }
}
