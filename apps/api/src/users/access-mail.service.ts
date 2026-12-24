import { type AccessMailOutcome, type Language } from "@hakerl/shared";
import { Injectable, Logger } from "@nestjs/common";

import { escapeHtml } from "../channels/mail-content.js";
import {
  ChannelNotSetUpError,
  Mailer,
  type MailMessage,
  SendFailure,
} from "../channels/senders.js";
import { ApiError } from "../common/api-error.js";
import { SystemSettingsService } from "../system/system-settings.service.js";

interface Access {
  readonly kind: "invitation" | "reset";
  readonly to: string;
  readonly name: string;
  /** The language of the account (J8). */
  readonly language: Language;
  readonly temporaryPassword: string;
  /** The admin who made the account or set the password. */
  readonly by: string;
}

/**
 * The mail with the temporary password (I1, spec 4.8): to a new user, and to one whose
 * password an admin has reset. It goes out where a mail server is set up. The admin sees the
 * password either way, and whether the mail left: a mail that fails stops nothing.
 */
@Injectable()
export class AccessMailService {
  private readonly logger = new Logger(AccessMailService.name);

  constructor(
    private readonly mailer: Mailer,
    private readonly system: SystemSettingsService,
  ) {}

  async send(access: Access): Promise<AccessMailOutcome> {
    try {
      if ((await this.system.mailTransport()) === null) return "off";
      await this.mailer.send(accessMail(access, await this.system.publicUrl()));
      return "sent";
    } catch (error) {
      if (error instanceof ChannelNotSetUpError) return "off";
      // The reason without address or password; both are in the mail, never in the log.
      const reason =
        error instanceof SendFailure
          ? error.reason
          : error instanceof ApiError
            ? "password unreadable"
            : "send failed";
      this.logger.warn(`The mail with a temporary password did not go out: ${reason}`);
      return "failed";
    }
  }
}

/** The words of the mail (J8). */
const WORDS: Readonly<
  Record<
    Language,
    {
      readonly hello: (name: string) => string;
      readonly invited: (by: string) => string;
      readonly reset: (by: string) => string;
      readonly after: string;
      readonly stranger: (by: string) => string;
      readonly unexpected: (by: string) => string;
      readonly noAddress: (by: string) => string;
      readonly invitedSubject: string;
      readonly resetSubject: string;
      readonly signIn: string;
      readonly email: string;
      readonly password: string;
    }
  >
> = {
  de: {
    hello: (name) => `Hallo ${name},`,
    invited: (by) =>
      `${by} hat für dich ein Konto in Hakerl angelegt. Hakerl ist die App deines Teams für Aufgaben, Listen und Boards.`,
    reset: (by) =>
      `${by} hat dein Passwort in Hakerl zurückgesetzt. Das alte Passwort gilt nicht mehr.`,
    after:
      "Bei der ersten Anmeldung damit wählst du ein eigenes Passwort. Danach gilt das vorläufige nicht mehr.",
    stranger: (by) => `Kennst du ${by} nicht? Dann lösche diese E-Mail.`,
    unexpected: (by) => `Hast du das nicht erwartet? Dann frag bei ${by} nach.`,
    noAddress: (by) => `Die Adresse von Hakerl bekommst du von ${by}.`,
    invitedSubject: "Dein Zugang zu Hakerl",
    resetSubject: "Dein neues vorläufiges Passwort für Hakerl",
    signIn: "Anmelden",
    email: "E-Mail-Adresse",
    password: "Vorläufiges Passwort",
  },
  en: {
    hello: (name) => `Hello ${name},`,
    invited: (by) =>
      `${by} has created an account in Hakerl for you. Hakerl is your team’s app for tasks, lists and boards.`,
    reset: (by) => `${by} has reset your password in Hakerl. The old password no longer works.`,
    after:
      "When you first sign in with it, you choose a password of your own. After that the temporary one no longer works.",
    stranger: (by) => `You don’t know ${by}? Then delete this e-mail.`,
    unexpected: (by) => `You didn’t expect this? Then ask ${by}.`,
    noAddress: (by) => `You get the address of Hakerl from ${by}.`,
    invitedSubject: "Your access to Hakerl",
    resetSubject: "Your new temporary password for Hakerl",
    signIn: "Sign in",
    email: "E-mail address",
    password: "Temporary password",
  },
};

/** The mail in words. Names come from users: in the HTML part they are never markup. */
export function accessMail(access: Access, publicUrl: string | null): MailMessage {
  const { to, name, by, temporaryPassword } = access;
  const invited = access.kind === "invitation";
  const link = publicUrl === null ? null : `${publicUrl}/login`;
  const words = WORDS[access.language];
  const intro = invited ? words.invited(by) : words.reset(by);
  const { after } = words;
  const warning = invited ? words.stranger(by) : words.unexpected(by);
  const where = link ?? words.noAddress(by);
  return {
    to,
    subject: invited ? words.invitedSubject : words.resetSubject,
    text: [
      words.hello(name),
      "",
      intro,
      "",
      `${words.signIn}: ${where}`,
      `${words.email}: ${to}`,
      `${words.password}: ${temporaryPassword}`,
      "",
      after,
      "",
      warning,
    ].join("\n"),
    html: [
      `<p>${escapeHtml(words.hello(name))}</p>`,
      `<p>${escapeHtml(intro)}</p>`,
      `<p>${words.signIn}: ${
        link ? `<a href="${escapeHtml(link)}">${escapeHtml(link)}</a>` : escapeHtml(where)
      }<br>${words.email}: ${escapeHtml(to)}<br>${words.password}: <code style="font-size:16px">${escapeHtml(temporaryPassword)}</code></p>`,
      `<p>${escapeHtml(after)}</p>`,
      `<p>${escapeHtml(warning)}</p>`,
    ].join(""),
  };
}
