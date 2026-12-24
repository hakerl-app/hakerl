import { z } from "zod";

import { emailSchema } from "./auth.js";
import { hostNameSchema } from "./system.js";

/**
 * Tasks by e-mail (F6, spec 4.21): a mailbox that belongs to Hakerl alone. Every
 * minute Hakerl fetches its mails over IMAP, turns each one from a known sender into a task in
 * the sender's inbox and deletes it afterwards. Each person writes to an address of their own,
 * the address of the mailbox with a key: `aufgaben+k3y8x2m4q7ab@firma.at`.
 */

/** How the connection to the IMAP server is protected. */
export const MAIL_INBOX_SECURITIES = ["TLS", "STARTTLS", "NONE"] as const;
export type MailInboxSecurity = (typeof MAIL_INBOX_SECURITIES)[number];

/** The mailbox as the admin sees it. The password itself never leaves the server. */
export interface MailInboxSettings {
  readonly enabled: boolean;
  /** The address of the mailbox, e.g. "aufgaben@firma.at". */
  readonly address: string;
  readonly host: string;
  readonly port: number;
  readonly security: MailInboxSecurity;
  readonly user: string;
  readonly hasPassword: boolean;
  /** The last four characters of the password, to recognise it. */
  readonly passwordHint: string | null;
  /** The folder that is fetched, "INBOX" unless the admin says otherwise. */
  readonly folder: string;
  /** Whether a mail needs the personal address with its key (protection against forged senders). */
  readonly requireKey: boolean;
}

/** Why a mail made no task. */
export const MAIL_DROP_REASONS = [
  /** More than 25 MB. */
  "TOO_LARGE",
  /** An automatic mail: an out-of-office reply, a bounce, a newsletter or a mailing list. */
  "AUTOMATIC",
  /** Sent by the mailbox itself. */
  "OWN",
  /** No account has the address of the sender, or there is not exactly one sender. */
  "UNKNOWN_SENDER",
  /** The account of the sender is blocked. */
  "BLOCKED",
  /** The personal address with the key of the sender is missing or wrong. */
  "KEY",
  /** More than 30 mails of one person within an hour. */
  "TOO_MANY",
  /** Not a mail that can be read. */
  "UNREADABLE",
] as const;
export type MailDropReason = (typeof MAIL_DROP_REASONS)[number];

/** The most mails one person turns into tasks within an hour. */
export const MAIL_TASKS_PER_HOUR = 30;
/** The largest mail Hakerl reads. */
export const MAIL_MAX_BYTES = 25 * 1024 * 1024;
/** The most files of one mail that become attachments. */
export const MAIL_MAX_ATTACHMENTS = 10;

/** An error Hakerl itself raises; the interface puts it into words. All others come from the server. */
export const MAILBOX_CANNOT_DELETE = "CANNOT_DELETE";

/** What the fetching did, for the admin. */
export interface MailInboxStatus {
  /** When Hakerl last reached the mailbox. */
  readonly lastRunAt: string | null;
  /** Why the last attempt failed, in the words of the server; null after a good one. */
  readonly lastError: string | null;
  readonly lastErrorAt: string | null;
  /** The day the counts below belong to (yyyy-mm-dd, in UTC). */
  readonly day: string | null;
  readonly created: number;
  readonly dropped: Partial<Record<MailDropReason, number>>;
}

/** GET /api/system/mail-inbox. */
export interface MailInboxInfo {
  /** Null until a mailbox is set up. */
  readonly settings: MailInboxSettings | null;
  readonly status: MailInboxStatus;
}

/**
 * PUT /api/system/mail-inbox: the whole mailbox at once. `password` left out keeps the stored
 * one; with another server, port, encryption or user it has to be given again.
 */
export const updateMailInboxSchema = z.strictObject({
  enabled: z.boolean(),
  address: emailSchema,
  host: hostNameSchema,
  port: z.number().int().min(1).max(65_535),
  security: z.enum(MAIL_INBOX_SECURITIES),
  user: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(500).optional(),
  folder: z
    .string()
    .trim()
    .min(1)
    .max(200)
    // eslint-disable-next-line no-control-regex
    .regex(/^[^\u0000-\u001f\u007f*%]+$/, "A folder name")
    .default("INBOX"),
  requireKey: z.boolean(),
});
export type UpdateMailInboxRequest = z.infer<typeof updateMailInboxSchema>;

/** POST /api/system/mail-inbox/test: the mailbox was reached; how many mails wait in it. */
export interface MailInboxTestResult {
  readonly messages: number;
}

/** GET /api/me/mail-address: the own address for tasks by e-mail; null without a mailbox. */
export interface MailAddress {
  readonly address: string | null;
}
