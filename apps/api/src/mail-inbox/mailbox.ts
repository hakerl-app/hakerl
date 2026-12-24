import { MAIL_MAX_BYTES, MAILBOX_CANNOT_DELETE } from "@hakerl/shared";
import { Logger } from "@nestjs/common";
import { ImapFlow, type ImapFlowOptions } from "imapflow";

import type { MailboxConnection } from "./mail-inbox-settings.service.js";

/** One mail of the mailbox: the whole mail, or null when it is larger than Hakerl reads. */
export type MailboxMail = Buffer | null;

/** How long the IMAP server may take to answer before the attempt counts as failed. */
const TIMEOUT_MS = 30_000;

/**
 * The mailbox that belongs to Hakerl (F6, spec 4.21), reached over IMAP. The fetching
 * hands every mail to `handle` and deletes it afterwards, whatever became of it. With
 * DELIVERY_STUB=1 an empty stand-in takes its place; tests give it mails of their own.
 */
export abstract class Mailbox {
  /** Signs in and counts the mails in the folder, without touching them. */
  abstract count(connection: MailboxConnection): Promise<number>;

  /**
   * Hands up to `max` mails, oldest first, to `handle` and deletes each one once `handle` is
   * done with it. A mail whose handling throws stays in the mailbox and stops the run.
   * @returns how many mails were handled
   */
  abstract drain(
    connection: MailboxConnection,
    max: number,
    handle: (mail: MailboxMail) => Promise<void>,
  ): Promise<number>;
}

/** The connection options for imapflow; no logging, short time limits. */
export function imapOptions(connection: MailboxConnection): ImapFlowOptions {
  return {
    host: connection.host,
    port: connection.port,
    secure: connection.security === "TLS",
    // STARTTLS is required, never only tried: the password must not travel in the clear.
    doSTARTTLS: connection.security === "STARTTLS",
    auth: { user: connection.user, pass: connection.password },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  };
}

/** What draining needs of imapflow, with the folder open. */
export type OpenFolder = Pick<ImapFlow, "mailbox" | "fetchAll" | "fetchOne" | "messageDelete">;

/** The admin reads this in the status, next to the words of the IMAP server. */

/**
 * Hands the oldest mails of the open folder to `handle` and deletes each one afterwards. A
 * mail that cannot be deleted stops the run; `undeleted` remembers it, so that the next run
 * only tries to delete it again instead of making a second task of it.
 */
export async function drainFolder(
  client: OpenFolder,
  place: string,
  max: number,
  handle: (mail: MailboxMail) => Promise<void>,
  undeleted: Set<string>,
): Promise<number> {
  const folder = client.mailbox;
  if (!folder || folder.exists === 0) return 0;
  if (folder.readOnly) throw new Error(MAILBOX_CANNOT_DELETE);
  // The oldest mails first, by their size; the content is fetched one by one.
  const list = await client.fetchAll("1:*", { uid: true, size: true }, { uid: false });
  let handled = 0;
  for (const entry of list.slice(0, max)) {
    const uid = String(entry.uid);
    const key = [place, String(folder.uidValidity), uid].join("\n");
    if (!undeleted.has(key)) {
      let mail: MailboxMail = null;
      if ((entry.size ?? 0) <= MAIL_MAX_BYTES) {
        const message = await client.fetchOne(uid, { source: true }, { uid: true });
        // Somebody else took the mail away in the meantime.
        if (!message) continue;
        mail = message.source ?? null;
      }
      await handle(mail);
      undeleted.add(key);
      handled += 1;
    }
    if (!(await client.messageDelete(uid, { uid: true }))) throw new Error(MAILBOX_CANNOT_DELETE);
    undeleted.delete(key);
  }
  return handled;
}

/** The mailbox on an IMAP server, with imapflow. */
export class ImapMailbox extends Mailbox {
  private readonly logger = new Logger("MailInbox");
  /** Mails that were handled but could not be deleted: they are never handled again. */
  private readonly undeleted = new Set<string>();

  async count(connection: MailboxConnection): Promise<number> {
    return this.session(connection, async (client) => {
      const status = await client.status(connection.folder, { messages: true });
      return status ? (status.messages ?? 0) : 0;
    });
  }

  async drain(
    connection: MailboxConnection,
    max: number,
    handle: (mail: MailboxMail) => Promise<void>,
  ): Promise<number> {
    return this.session(connection, async (client) => {
      const lock = await client.getMailboxLock(connection.folder);
      try {
        const place = [connection.host, connection.user, connection.folder].join("\n");
        return await drainFolder(client, place, max, handle, this.undeleted);
      } finally {
        lock.release();
      }
    });
  }

  /** Signs in, does the work and signs out again; the connection never stays open. */
  private async session<T>(
    connection: MailboxConnection,
    work: (client: ImapFlow) => Promise<T>,
  ): Promise<T> {
    const client = new ImapFlow(imapOptions(connection));
    // Without a listener an error of the socket after the work would end the process.
    client.on("error", (error: unknown) => {
      this.logger.warn(
        `IMAP connection failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
    await client.connect();
    try {
      return await work(client);
    } finally {
      await client.logout().catch(() => {
        client.close();
      });
    }
  }
}

/**
 * A mailbox in memory (DELIVERY_STUB=1 and tests): empty unless mails are put into it. `fail`
 * makes the next attempt fail like an IMAP server that cannot be reached.
 */
export class MemoryMailbox extends Mailbox {
  readonly mails: MailboxMail[] = [];
  /** The connections the fetching used, newest last. */
  readonly seen: MailboxConnection[] = [];
  fail: string | null = null;

  put(...mails: MailboxMail[]): void {
    this.mails.push(...mails);
  }

  count(connection: MailboxConnection): Promise<number> {
    this.seen.push(connection);
    if (this.fail) return Promise.reject(new Error(this.fail));
    return Promise.resolve(this.mails.length);
  }

  async drain(
    connection: MailboxConnection,
    max: number,
    handle: (mail: MailboxMail) => Promise<void>,
  ): Promise<number> {
    this.seen.push(connection);
    if (this.fail) throw new Error(this.fail);
    let handled = 0;
    while (handled < max && this.mails.length > 0) {
      await handle(this.mails[0] ?? null);
      this.mails.shift();
      handled += 1;
    }
    return handled;
  }
}
