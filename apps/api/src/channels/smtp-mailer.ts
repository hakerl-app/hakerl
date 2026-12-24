import { createTransport } from "nodemailer";

import { ApiError } from "../common/api-error.js";
import type { SystemSettingsService } from "../system/system-settings.service.js";
import { ChannelNotSetUpError, Mailer, type MailMessage, SendFailure } from "./senders.js";

/** Longest wait for the mail server, per step: connecting, greeting, each answer. */
const TIMEOUT_MS = 10_000;

/** A reason without content, address or secret: the SMTP code or the kind of failure. */
function reasonOf(error: unknown): string {
  const { responseCode, code } = (error ?? {}) as { responseCode?: unknown; code?: unknown };
  if (typeof responseCode === "number") return `SMTP ${String(responseCode)}`;
  if (typeof code === "string" && /^[A-Z_]{2,40}$/.test(code)) return code;
  return "send failed";
}

/**
 * Sends mails through the mail server set up under Einstellungen → System (D4). The settings
 * are read for every mail, so a change takes effect at once, without a restart. Certificates
 * are always checked; with STARTTLS the server must offer it.
 */
export class SmtpMailer extends Mailer {
  constructor(private readonly system: SystemSettingsService) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    let settings;
    try {
      settings = await this.system.mailTransport();
    } catch (error) {
      if (error instanceof ApiError) throw new SendFailure("password unreadable");
      throw error;
    }
    if (!settings) throw new ChannelNotSetUpError("EMAIL");
    const transport = createTransport({
      host: settings.host,
      port: settings.port,
      secure: settings.security === "TLS",
      requireTLS: settings.security === "STARTTLS",
      ...(settings.user ? { auth: { user: settings.user, pass: settings.password ?? "" } } : {}),
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
      tls: { rejectUnauthorized: true },
    });
    try {
      await transport.sendMail({
        from: { name: settings.fromName, address: settings.fromAddress },
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
    } catch (error) {
      throw new SendFailure(reasonOf(error));
    } finally {
      transport.close();
    }
  }
}
