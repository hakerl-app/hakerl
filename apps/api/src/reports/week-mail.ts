import {
  groupWeekTasks,
  type Language,
  WEEK_MAIL_TASKS_MAX,
  WEEK_REPORT_PARTS,
  type WeekReport,
  type WeekReportPartName,
} from "@hakerl/shared";

import { escapeHtml } from "../channels/mail-content.js";
import type { MailMessage } from "../channels/senders.js";
import { writtenDay } from "../common/user-language.js";

/** The words of the mail (J8). */
const WORDS: Readonly<
  Record<
    Language,
    {
      readonly titles: Readonly<Record<WeekReportPartName, string>>;
      readonly until: string;
      readonly intro: (week: string) => string;
      readonly nothing: string;
      readonly more: (count: number) => string;
      readonly whole: string;
      readonly off: string;
      readonly subject: (week: string) => string;
    }
  >
> = {
  de: {
    titles: { done: "Erledigt", overdue: "Überfällig", next: "Nächste Woche fällig" },
    until: "bis",
    intro: (week) => `Deine Woche vom ${week}:`,
    nothing: "Nichts",
    more: (count) => (count === 1 ? "und eine weitere" : `und ${String(count)} weitere`),
    whole: "Der ganze Bericht:",
    off: "Den Wochenbericht schaltest du in Hakerl ab:",
    subject: (week) => `Hakerl: Wochenbericht ${week}`,
  },
  en: {
    titles: { done: "Done", overdue: "Overdue", next: "Due next week" },
    until: "to",
    intro: (week) => `Your week from ${week}:`,
    nothing: "Nothing",
    more: (count) => (count === 1 ? "and one more" : `and ${String(count)} more`),
    whole: "The whole report:",
    off: "You switch the weekly report off in Hakerl:",
    subject: (week) => `Hakerl: weekly report ${week}`,
  },
};

/** The weekly report as a mail (D12), grouped by project; the page has what does not fit. */
export function weekMailFor(
  to: string,
  report: WeekReport,
  publicUrl: string,
  language: Language,
): MailMessage {
  const words = WORDS[language];
  const page = `${publicUrl}/reports/week?woche=${report.from}`;
  const settings = `${publicUrl}/settings/notifications`;
  const text: string[] = [];
  const html: string[] = [];
  const paragraph = (line: string) => {
    text.push(line, "");
    html.push(`<p>${escapeHtml(line)}</p>`);
  };
  const week = `${writtenDay(report.from, language, false)} ${words.until} ${writtenDay(report.to, language)}`;
  paragraph(words.intro(week));
  for (const name of WEEK_REPORT_PARTS) {
    const { total, tasks } = report[name];
    const title = `${words.titles[name]} (${String(total)})`;
    text.push(title);
    html.push(`<h2>${escapeHtml(title)}</h2>`);
    if (total === 0) text.push(`- ${words.nothing}`);
    const shown = tasks.slice(0, WEEK_MAIL_TASKS_MAX);
    if (total === 0) html.push(`<p>${words.nothing}</p>`);
    for (const { group, tasks: inGroup } of groupWeekTasks(shown, "project")) {
      const heading = group?.name ?? "";
      text.push(heading);
      html.push(`<h3>${escapeHtml(heading)}</h3><ul>`);
      for (const task of inGroup) {
        const about = [writtenDay(task.day, language, false), ...task.people].join(" · ");
        const link = `${publicUrl}/tasks/${task.id}`;
        text.push(`- ${task.title} (${about})`, `  ${link}`);
        html.push(
          `<li><a href="${escapeHtml(link)}">${escapeHtml(task.title)}</a> (${escapeHtml(about)})</li>`,
        );
      }
      html.push("</ul>");
    }
    const more = total - shown.length;
    if (more > 0) {
      const line = words.more(more);
      text.push(line);
      html.push(`<p>${line}</p>`);
    }
    text.push("");
  }
  text.push(`${words.whole} ${page}`, "", `${words.off} ${settings}`);
  html.push(
    `<p>${words.whole} <a href="${escapeHtml(page)}">${escapeHtml(page)}</a></p>`,
    `<p>${words.off} <a href="${escapeHtml(settings)}">${escapeHtml(settings)}</a></p>`,
  );
  return {
    to,
    subject: words.subject(week),
    text: text.join("\n"),
    html: html.join(""),
  };
}
