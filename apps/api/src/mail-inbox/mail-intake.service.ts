import { Readable } from "node:stream";

import {
  attachmentContentType,
  cleanFileName,
  dateInZone,
  languageOf,
  MAIL_MAX_ATTACHMENTS,
  MAIL_MAX_BYTES,
  MAIL_TASKS_PER_HOUR,
  type MailDropReason,
} from "@hakerl/shared";
import { Injectable, Logger } from "@nestjs/common";
import { type Attachment, type ParsedMail, simpleParser } from "mailparser";

import { AttachmentsService } from "../attachments/attachments.service.js";
import { matchesSignature } from "../attachments/file-signature.js";
import { PrismaService } from "../database/prisma.service.js";
import { TasksService } from "../tasks/tasks.service.js";
import type { MailIntakeOptions } from "./mail-inbox-settings.service.js";
import {
  descriptionOf,
  isAutomatic,
  isMailbox,
  keysOf,
  recipientsOf,
  sendersOf,
  titleOf,
} from "./mail-text.js";

const HOUR_MS = 60 * 60 * 1000;
/** HTML longer than this is not turned into text; the mail then has no description. */
const HTML_TO_TEXT_MAX = 2_000_000;

/** What became of one mail. */
export type MailOutcome =
  | {
      readonly created: true;
      readonly taskId: string;
      readonly projectId: string;
      /** Files that became attachments. */
      readonly attachments: number;
    }
  | { readonly created: false; readonly reason: MailDropReason };

const dropped = (reason: MailDropReason): MailOutcome => ({ created: false, reason });

/** The files of a mail: those that become attachments, and the names of those that do not. */
interface MailFiles {
  readonly take: readonly { readonly name: string; readonly content: Buffer }[];
  readonly leftOut: readonly string[];
}

/**
 * Turns one mail into a task (F6, spec 4.21), without knowing where it came from: the
 * fetching hands over the raw mail. A mail becomes a task in the inbox of its sender when the
 * sender has an account that is not blocked, it was not sent by a machine and, if the admin
 * asks for it, it went to the sender's personal address. Anything else is dropped without an
 * answer; only the reason is counted.
 */
@Injectable()
export class MailIntakeService {
  private readonly logger = new Logger("MailInbox");

  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly attachments: AttachmentsService,
  ) {}

  async accept(raw: Buffer, options: MailIntakeOptions, now = new Date()): Promise<MailOutcome> {
    if (raw.length > MAIL_MAX_BYTES) return dropped("TOO_LARGE");
    let mail: ParsedMail;
    try {
      mail = await simpleParser(raw, {
        keepCidLinks: true,
        skipImageLinks: true,
        skipTextToHtml: true,
        maxHtmlLengthToParse: HTML_TO_TEXT_MAX,
      });
    } catch {
      return dropped("UNREADABLE");
    }
    if (isAutomatic(mail)) return dropped("AUTOMATIC");
    const senders = sendersOf(mail);
    const sender = senders.length === 1 ? senders[0] : undefined;
    if (!sender) return dropped("UNKNOWN_SENDER");
    if (isMailbox(sender, options.address)) return dropped("OWN");
    const user = await this.prisma.user.findUnique({
      where: { email: sender },
      select: { id: true, timezone: true, language: true, disabledAt: true, mailKey: true },
    });
    if (!user) return dropped("UNKNOWN_SENDER");
    if (user.disabledAt) return dropped("BLOCKED");
    if (
      options.requireKey &&
      (user.mailKey === null || !keysOf(recipientsOf(mail), options.address).includes(user.mailKey))
    ) {
      return dropped("KEY");
    }
    const recent = await this.prisma.taskEvent.count({
      where: {
        actorId: user.id,
        kind: "CREATED",
        createdAt: { gt: new Date(now.getTime() - HOUR_MS) },
        via: { path: ["kind"], equals: "EMAIL" },
      },
    });
    if (recent >= MAIL_TASKS_PER_HOUR) return dropped("TOO_MANY");

    const files = this.filesOf(mail.attachments);
    const language = languageOf(user.language);
    const task = await this.tasks.createFromMail(
      { id: user.id, timezone: user.timezone },
      {
        title: titleOf(mail.subject, dateInZone(now, user.timezone), language),
        description: descriptionOf(mail.text, files.leftOut, language),
      },
    );
    let attached = 0;
    for (const file of files.take) {
      try {
        await this.attachments.upload(
          user.id,
          task.id,
          file.name,
          Readable.from([file.content]),
          file.content.length,
        );
        attached += 1;
      } catch (error) {
        // The task stays; a file that could not be stored is missing from it.
        this.logger.warn(
          `A file of a mail could not be stored: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return { created: true, taskId: task.id, projectId: task.projectId, attachments: attached };
  }

  /**
   * The files of a mail that become attachments: up to ten with an allowed type and size.
   * Pictures embedded in the text (a logo in a signature) are not files of the mail.
   */
  private filesOf(parts: readonly Attachment[]): MailFiles {
    const maxBytes = this.attachments.limits().maxBytes;
    const take: { name: string; content: Buffer }[] = [];
    const leftOut: string[] = [];
    for (const part of parts) {
      if (part.related) continue;
      const name = cleanFileName(part.filename ?? "");
      const contentType = name ? attachmentContentType(name) : null;
      if (
        !name ||
        !contentType ||
        part.content.length === 0 ||
        part.content.length > maxBytes ||
        !matchesSignature(contentType, part.content) ||
        take.length >= MAIL_MAX_ATTACHMENTS
      ) {
        leftOut.push(name || "Anhang ohne Namen");
        continue;
      }
      take.push({ name, content: part.content });
    }
    return { take, leftOut };
  }
}
