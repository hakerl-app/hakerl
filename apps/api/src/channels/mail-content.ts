import type { Language, NotificationType } from "@hakerl/shared";

import type { MailMessage } from "./senders.js";
import { sentenceOf } from "./texts.js";

/** A notification as the mail needs it. */
export interface MailItem {
  readonly id: string;
  readonly type: NotificationType;
  readonly title: string;
  readonly actorName: string | null;
  readonly taskId: string | null;
  readonly projectId: string | null;
}

/** Text for the HTML part: what came from users is never markup. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Where a notification leads in Hakerl, as at the bell: its task, else its project, else the
 * settings it is about: the backup (I11) or the budget of the AI. `notification` marks it as read on arrival.
 */
export function linkOf(publicUrl: string, item: MailItem): string {
  const place = item.taskId
    ? `/tasks/${item.taskId}`
    : item.projectId
      ? `/projects/${item.projectId}`
      : item.type === "BACKUP_PROBLEM"
        ? "/settings/system"
        : "/settings/ai?tab=budget";
  const glue = place.includes("?") ? "&" : "?";
  return `${publicUrl}${place}${glue}notification=${item.id}`;
}

/** The words around the notifications (J8). */
const MAIL: Readonly<
  Record<
    Language,
    {
      readonly digest: (count: number) => string;
      readonly several: (count: number) => string;
      readonly daily: string;
      readonly now: string;
      readonly footer: string;
    }
  >
> = {
  de: {
    digest: (count) =>
      `Hakerl: Zusammenfassung mit ${String(count)} ${count === 1 ? "Benachrichtigung" : "Benachrichtigungen"}`,
    several: (count) => `Hakerl: ${String(count)} neue Benachrichtigungen`,
    daily: "Das ist seit gestern in Hakerl passiert:",
    now: "Neu in Hakerl:",
    footer: "Welche E-Mails du bekommst, stellst du in Hakerl ein:",
  },
  en: {
    digest: (count) =>
      `Hakerl: summary with ${String(count)} ${count === 1 ? "notification" : "notifications"}`,
    several: (count) => `Hakerl: ${String(count)} new notifications`,
    daily: "This has happened in Hakerl since yesterday:",
    now: "New in Hakerl:",
    footer: "You choose in Hakerl which e-mails you get:",
  },
};

/**
 * One mail with notifications of one user: those of one run of the job (at once), or all of a
 * day (the daily mail at 07:00). The same sentences as at the bell, each with its link; at the
 * end the link to the settings.
 */
export function mailFor(
  to: string,
  items: readonly MailItem[],
  publicUrl: string,
  language: Language,
  daily = false,
): MailMessage {
  const words = MAIL[language];
  const lines = items.map((item) => ({
    sentence: sentenceOf(item, language),
    link: linkOf(publicUrl, item),
  }));
  const subject = daily
    ? words.digest(lines.length)
    : lines.length === 1
      ? `Hakerl: ${lines[0]?.sentence ?? ""}`
      : words.several(lines.length);
  const settings = `${publicUrl}/settings/notifications`;
  const intro = daily ? words.daily : words.now;
  const { footer } = words;
  return {
    to,
    subject,
    text: [
      intro,
      "",
      ...lines.map(({ sentence, link }) => `- ${sentence}\n  ${link}`),
      "",
      `${footer} ${settings}`,
    ].join("\n"),
    html: [
      `<p>${escapeHtml(intro)}</p>`,
      `<ul>${lines
        .map(
          ({ sentence, link }) =>
            `<li><a href="${escapeHtml(link)}">${escapeHtml(sentence)}</a></li>`,
        )
        .join("")}</ul>`,
      `<p>${escapeHtml(footer)} <a href="${escapeHtml(settings)}">${escapeHtml(settings)}</a></p>`,
    ].join(""),
  };
}
