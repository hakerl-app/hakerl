import {
  groupWeekTasks,
  WEEK_REPORT_PARTS,
  type WeekReport,
  type WeekReportGroupBy,
} from "@hakerl/shared";
import type { TFunction } from "i18next";

// A day without a zone is the same day everywhere.
const asUtc = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** "21.–27. Dezember 2026": the week in words. */
export function weekName({ from, to }: { from: string; to: string }, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).formatRange(asUtc(from), asUtc(to));
}

/** The report as plain text for "Kopieren" (D12): the same tasks and groups as in sight. */
export function weekReportText(
  t: TFunction,
  report: WeekReport,
  groupBy: WeekReportGroupBy,
  locale: string,
): string {
  // Never "Heute": the text is read on another day.
  const date = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });
  const lines = [t("reports.week.textTitle", { week: weekName(report, locale) })];
  for (const part of WEEK_REPORT_PARTS) {
    const { total, tasks } = report[part];
    lines.push("", `${t(`reports.week.parts.${part}`)}: ${String(total)}`);
    for (const { group, tasks: inGroup } of groupWeekTasks(tasks, groupBy)) {
      lines.push(group?.name ?? t("reports.week.noCustomer"));
      for (const task of inGroup) {
        lines.push(`- ${[task.title, date.format(asUtc(task.day)), ...task.people].join(" · ")}`);
      }
    }
    if (tasks.length < total) {
      lines.push(t("reports.firstOf", { count: tasks.length, total }));
    }
  }
  return lines.join("\n");
}
