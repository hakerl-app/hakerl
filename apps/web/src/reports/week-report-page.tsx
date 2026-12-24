import {
  addDays,
  groupWeekTasks,
  isCalendarDate,
  mondayOf,
  WEEK_REPORT_GROUPS,
  WEEK_REPORT_PARTS,
  WEEK_REPORT_SCOPES,
  type WeekReport,
  type WeekReportGroupBy,
  type WeekReportPart,
  type WeekReportPartName,
  type WeekReportTask,
} from "@hakerl/shared";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { CopyButton } from "@/components/copy-button";
import { FormError } from "@/components/form-error";
import { GroupHead } from "@/components/group-head";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/checkbox";
import { describeDay } from "@/lib/day-text";
import { useToday } from "@/lib/use-today";

import { useWeekReport } from "./queries";
import { ReportNav } from "./report-nav";
import { weekName, weekReportText } from "./week-report-text";

/**
 * "Woche" (D12): what was done from Monday to Sunday, what is overdue, and what comes due in
 * the week after. The address keeps the week and the choices; "Kopieren" hands the report on.
 */
export function WeekReportPage() {
  const { t, i18n } = useTranslation();
  const today = useToday();
  const [params, setParams] = useSearchParams();
  const asked = params.get("woche");
  const monday = mondayOf(asked && isCalendarDate(asked) ? asked : today);
  const groupBy = WEEK_REPORT_GROUPS.find((group) => group === params.get("nach")) ?? "project";
  const scope = WEEK_REPORT_SCOPES.find((name) => name === params.get("umfang")) ?? "all";
  const report = useWeekReport({ week: monday, scope });
  const week = weekName({ from: monday, to: addDays(monday, 6) }, i18n.language);
  const headingId = useId();
  /** Null takes the choice out of the address: it is the one the page begins with. */
  const change = (name: "woche" | "nach" | "umfang", value: string | null) => {
    setParams(
      (before) => {
        const next = new URLSearchParams(before);
        if (value === null) next.delete(name);
        else next.set(name, value);
        return next;
      },
      { replace: true },
    );
  };
  const show = (day: string) => {
    change("woche", day === mondayOf(today) ? null : day);
  };

  return (
    <div className="flex max-w-180 flex-col gap-6">
      <ReportNav />
      <p className="text-muted-foreground">{t("reports.week.intro")}</p>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={headingId} aria-live="polite" className="mr-auto text-lg font-semibold">
            {week}
          </h2>
          <Button
            type="button"
            variant="secondary"
            disabled={monday === mondayOf(today)}
            onClick={() => {
              show(mondayOf(today));
            }}
          >
            {t("reports.week.thisWeek")}
          </Button>
          <span className="flex">
            <Button
              type="button"
              variant="icon"
              aria-label={t("board.calendar.previousWeek")}
              onClick={() => {
                show(addDays(monday, -7));
              }}
            >
              <ChevronLeftIcon aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="icon"
              aria-label={t("board.calendar.nextWeek")}
              onClick={() => {
                show(addDays(monday, 7));
              }}
            >
              <ChevronRightIcon aria-hidden="true" />
            </Button>
          </span>
        </div>
        <div className="flex flex-wrap gap-3">
          <Segmented
            name="week-scope"
            aria-label={t("reports.week.scope")}
            value={scope}
            onValueChange={(next) => {
              change("umfang", next === "all" ? null : next);
            }}
            options={WEEK_REPORT_SCOPES.map((name) => ({
              value: name,
              label: t(`reports.week.scopes.${name}`),
            }))}
          />
          <Segmented
            name="week-group"
            aria-label={t("reports.week.groupBy")}
            value={groupBy}
            onValueChange={(next) => {
              change("nach", next === "project" ? null : next);
            }}
            options={WEEK_REPORT_GROUPS.map((name) => ({
              value: name,
              label: t(`reports.week.groups.${name}`),
            }))}
          />
        </div>
      </div>
      <FormError message={report.error ? errorMessage(t, report.error) : null} />
      {report.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {report.data ? <Report report={report.data} groupBy={groupBy} today={today} /> : null}
    </div>
  );
}

function Report({
  report,
  groupBy,
  today,
}: {
  report: WeekReport;
  groupBy: WeekReportGroupBy;
  today: string;
}) {
  const { t, i18n } = useTranslation();
  return (
    <>
      <div className="flex items-center gap-2">
        <CopyButton
          value={weekReportText(t, report, groupBy, i18n.language)}
          what={t("reports.week.what")}
        />
      </div>
      {WEEK_REPORT_PARTS.map((name) => (
        <Part key={name} name={name} part={report[name]} groupBy={groupBy} today={today} />
      ))}
    </>
  );
}

function Part({
  name,
  part,
  groupBy,
  today,
}: {
  name: WeekReportPartName;
  part: WeekReportPart;
  groupBy: WeekReportGroupBy;
  today: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-lg font-semibold">
        {t(`reports.week.parts.${name}`)}{" "}
        <span className="text-sm font-normal text-muted-foreground">
          <span aria-hidden="true">{part.total}</span>
          <span className="sr-only">{t("nav.count", { count: part.total })}</span>
        </span>
      </h2>
      {part.total === 0 ? (
        <p className="text-muted-foreground">{t(`reports.week.nothing.${name}`)}</p>
      ) : null}
      {groupWeekTasks(part.tasks, groupBy).map(({ group, tasks }) => (
        <div key={group?.id ?? "none"} className="flex flex-col gap-1">
          <GroupHead
            level={3}
            count={tasks.length}
            countLabel={t("nav.count", { count: tasks.length })}
          >
            {group?.name ?? t("reports.week.noCustomer")}
          </GroupHead>
          <ul className="flex flex-col divide-y rounded-lg border bg-card">
            {tasks.map((task) => (
              <TaskLine
                key={task.id}
                task={task}
                today={today}
                // Under a customer the project says where the task is.
                project={groupBy === "customer" ? task.project.name : null}
              />
            ))}
          </ul>
        </div>
      ))}
      {part.tasks.length < part.total ? (
        <p className="text-sm text-muted-foreground">
          {t("reports.firstOf", { count: part.tasks.length, total: part.total })}
        </p>
      ) : null}
    </section>
  );
}

function TaskLine({
  task,
  today,
  project,
}: {
  task: WeekReportTask;
  today: string;
  project: string | null;
}) {
  const { t, i18n } = useTranslation();
  const about = [
    describeDay(task.day, "", today, i18n.language, t),
    ...(project === null ? [] : [project]),
    ...task.people,
  ];
  return (
    <li>
      <Link
        to={`/tasks/${task.id}`}
        className="flex min-h-13 flex-col justify-center px-4 py-2 hover:bg-muted"
      >
        <span className="name-wrap font-medium">{task.title}</span>
        <span className="text-sm text-muted-foreground">{about.join(" · ")}</span>
      </Link>
    </li>
  );
}
