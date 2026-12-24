import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { ApiError } from "../common/api-error.js";
import type {
  MailTransportSettings,
  SystemSettingsService,
} from "../system/system-settings.service.js";
import { ChannelNotSetUpError, SendFailure } from "./senders.js";
import { SmtpMailer } from "./smtp-mailer.js";

// The mail sender (D4) against a server on this machine that answers like a mail server that
// refuses: it never reaches the outside, and the reason it gives has no content.

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

/** A server on 127.0.0.1 that greets with this line and then closes. */
async function refusing(greeting: string): Promise<number> {
  const server = createServer((socket) => {
    socket.end(`${greeting}\r\n`);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

const settings = (port: number): MailTransportSettings => ({
  host: "127.0.0.1",
  port,
  security: "STARTTLS",
  user: null,
  password: null,
  fromName: "Hakerl",
  fromAddress: "hakerl@example.at",
});

const system = (answer: () => Promise<MailTransportSettings | null>) =>
  ({ mailTransport: answer }) as unknown as SystemSettingsService;

const MAIL = {
  to: "max@example.com",
  subject: "Hakerl: Geheimer Titel",
  text: "Geheimer Titel",
  html: "<p>Geheimer Titel</p>",
};

/** The error a send ends with. */
async function failureOf(mailer: SmtpMailer): Promise<unknown> {
  try {
    await mailer.send(MAIL);
  } catch (error) {
    return error;
  }
  throw new Error("The mail went out");
}

describe("SmtpMailer (D4)", () => {
  it("says the channel is not set up while no mail server is stored", async () => {
    const error = await failureOf(new SmtpMailer(system(() => Promise.resolve(null))));
    expect(error).toBeInstanceOf(ChannelNotSetUpError);
  });

  it("names the SMTP code of a server that refuses, and nothing of the mail", async () => {
    const port = await refusing("554 5.7.1 Kein Zugang");
    const error = await failureOf(new SmtpMailer(system(() => Promise.resolve(settings(port)))));
    expect(error).toBeInstanceOf(SendFailure);
    expect((error as SendFailure).reason).toBe("SMTP 554");
  });

  it("names the kind of failure when nothing answers", async () => {
    const port = await refusing("220 bereit");
    servers[0]?.close();
    const error = await failureOf(new SmtpMailer(system(() => Promise.resolve(settings(port)))));
    expect(error).toBeInstanceOf(SendFailure);
    expect((error as SendFailure).reason).toMatch(/^[A-Z_]+$/);
    expect((error as SendFailure).reason).not.toContain("Geheimer");
  });

  it("turns a password that cannot be read into a reason without the error itself", async () => {
    const error = await failureOf(
      new SmtpMailer(
        system(() =>
          Promise.reject(new ApiError(409, "MAIL_PASSWORD_UNREADABLE", "cannot be read")),
        ),
      ),
    );
    expect((error as SendFailure).reason).toBe("password unreadable");
  });
});
