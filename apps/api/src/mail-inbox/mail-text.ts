import { DESCRIPTION_MAX, type Language, TASK_TITLE_MAX } from "@hakerl/shared";
import type { AddressObject, EmailAddress, HeaderValue, ParsedMail } from "mailparser";
import { parseAddressHeader } from "mailparser";

import { writtenDay } from "../common/user-language.js";

/**
 * The plain rules of tasks by e-mail (F6, spec 4.21), without a database: which mails
 * are automatic, who sent a mail, which personal keys it was sent to, and how subject and text
 * become title and description.
 */

/** "Re:", "AW:", "WG:", "Fwd:" and their kin in front of a subject, also "Re[2]:" and "AW (3):". */
const PREFIX =
  /^(?:(?:re|aw|wg|fw|fwd|antw|antwort|sv|vs|tr|wtr|rif|enc|res)(?:\s*\[\d+\]|\s*\(\d+\))?\s*:\s*)+/iu;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
/** At most this many names of files that were left out are listed in the description. */
const LEFT_NAMES_MAX = 20;

/** Cuts a text to `max` UTF-16 units without splitting a character in two. */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

/**
 * The title of the task: the subject without the prefixes of replies and forwards, on one
 * line and at most 300 characters. Without a subject: "E-Mail vom 18.12.2026".
 * @param today the day the mail arrives, yyyy-mm-dd, on the sender's clocks
 */
export function titleOf(subject: string | undefined, today: string, language: Language): string {
  const line = (subject ?? "").replace(CONTROL, " ").replace(/\s+/gu, " ").trim();
  const title = line.replace(PREFIX, "").trim();
  if (title) return cut(title, TASK_TITLE_MAX).trim();
  return `${language === "de" ? "E-Mail vom" : "E-mail of"} ${writtenDay(today, language)}`;
}

/**
 * The description of the task: the text of the mail with tidy line ends, at most 20 000
 * characters. Files that were left out are named in a sentence at the end.
 */
export function descriptionOf(
  text: string | undefined,
  leftOut: readonly string[],
  language: Language,
): string {
  const body = (text ?? "")
    .replace(/\r\n?/gu, "\n")
    .replace(CONTROL, "")
    .replace(/[ \t]+$/gmu, "")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  const note = leftOutNote(leftOut, language);
  const room = DESCRIPTION_MAX - (note ? note.length + 2 : 0);
  const fitted = body.length > room ? `${cut(body, room - 1).trimEnd()}…` : body;
  if (!note) return fitted;
  return fitted ? `${fitted}\n\n${note}` : note;
}

function leftOutNote(names: readonly string[], language: Language): string {
  if (names.length === 0) return "";
  const shown = names.slice(0, LEFT_NAMES_MAX).map((name) => cut(name.replace(CONTROL, ""), 120));
  const more = names.length - shown.length;
  const list = shown.join(", ");
  if (language === "de") {
    return `Nicht übernommene Anhänge: ${list}${more > 0 ? ` und ${String(more)} weitere` : ""}.`;
  }
  return `Attachments left out: ${list}${more > 0 ? ` and ${String(more)} more` : ""}.`;
}

/** The mailboxes of an address header, in lower case, groups opened up. */
function mailboxesOf(entries: readonly EmailAddress[]): string[] {
  return entries.flatMap((entry) =>
    entry.group ? mailboxesOf(entry.group) : entry.address ? [entry.address.toLowerCase()] : [],
  );
}

function isAddressObject(value: unknown): value is AddressObject {
  return (
    typeof value === "object" && value !== null && Array.isArray((value as AddressObject).value)
  );
}

/** The addresses of a parsed header, whatever form mailparser gave it. */
function addressesOfHeader(value: HeaderValue | undefined): string[] {
  if (value === undefined) return [];
  const values: readonly unknown[] = Array.isArray(value) ? value : [value];
  return values.flatMap((item) => {
    if (isAddressObject(item)) return mailboxesOf(item.value);
    if (typeof item === "string") return mailboxesOf(parseAddressHeader(item).value);
    return [];
  });
}

/** The senders in `From`: exactly one for a mail that can become a task. */
export function sendersOf(mail: ParsedMail): string[] {
  return mail.from ? mailboxesOf(mail.from.value) : [];
}

/** Every address the mail went to: `To`, `Cc`, `Delivered-To` and `X-Original-To`. */
export function recipientsOf(mail: ParsedMail): string[] {
  return [
    ...addressesOfHeader(mail.headers.get("to")),
    ...addressesOfHeader(mail.headers.get("cc")),
    ...addressesOfHeader(mail.headers.get("delivered-to")),
    ...addressesOfHeader(mail.headers.get("x-original-to")),
  ];
}

function split(address: string): { local: string; domain: string } {
  const at = address.lastIndexOf("@");
  return { local: address.slice(0, at).toLowerCase(), domain: address.slice(at + 1).toLowerCase() };
}

/** The personal address for tasks by e-mail: `aufgaben+k3y8x2m4q7ab@firma.at`. */
export function personalAddress(mailbox: string, key: string): string {
  const { local, domain } = split(mailbox);
  return `${local}+${key}@${domain}`;
}

/** Whether an address is the mailbox itself, with or without a key. */
export function isMailbox(address: string, mailbox: string): boolean {
  const own = split(mailbox);
  const other = split(address);
  return (
    other.domain === own.domain &&
    (other.local === own.local || other.local.startsWith(`${own.local}+`))
  );
}

/** The keys of the personal addresses among the recipients: `aufgaben+<key>@firma.at`. */
export function keysOf(recipients: readonly string[], mailbox: string): string[] {
  const own = split(mailbox);
  return recipients.flatMap((address) => {
    const other = split(address);
    if (other.domain !== own.domain || !other.local.startsWith(`${own.local}+`)) return [];
    const key = other.local.slice(own.local.length + 1);
    return key ? [key] : [];
  });
}

/** The values of a header that is plain text, repeated or not. */
function textsOf(value: HeaderValue | undefined): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return [];
}

/**
 * Whether a mail was sent by a machine: an out-of-office reply, a bounce, a newsletter or a
 * mailing list. Hakerl never answers such a mail and makes no task of it.
 */
export function isAutomatic(mail: ParsedMail): boolean {
  const autoSubmitted = textsOf(mail.headers.get("auto-submitted"));
  if (autoSubmitted.some((value) => value.split(";")[0]?.trim().toLowerCase() !== "no")) {
    return true;
  }
  const precedence = textsOf(mail.headers.get("precedence"));
  if (
    precedence.some((value) =>
      ["bulk", "junk", "list", "auto_reply"].includes(value.trim().toLowerCase()),
    )
  ) {
    return true;
  }
  const keys = new Set(mail.headerLines.map((line) => line.key));
  if (
    ["list-id", "list-unsubscribe", "x-autoreply", "x-autorespond"].some((key) => keys.has(key))
  ) {
    return true;
  }
  // A bounce comes with an empty return path: "Return-Path: <>".
  return keys.has("return-path") && addressesOfHeader(mail.headers.get("return-path")).length === 0;
}
