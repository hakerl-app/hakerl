import {
  NO_CUSTOMER,
  type ReportChoice,
  TIME_REPORT_GROUPS,
  type TimeReport,
  type TimeReportGroup,
} from "@hakerl/shared";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ClockIcon, DownloadIcon } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { DateFormField } from "@/components/date-form-field";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { formatDuration } from "@/lib/duration";
import { useToday } from "@/lib/use-today";

import { REPORTS_KEY } from "./queries";
import { ReportNav } from "./report-nav";
import { nameOf, PERIODS, periodOf, readPeriod } from "./period";

/** What the address of the page keeps: the period, the grouping and the filters. */
const PARAM = {
  from: "von",
  to: "bis",
  groupBy: "nach",
  customerId: "kunde",
  projectId: "projekt",
  userId: "person",
} as const;
/** The value of a filter that keeps everything. */
const ALL = "";

/**
 * "Zeit" (A19): the time spent, added up by customer, project, person or month. The address
 * keeps every choice, so that a link leads to the same numbers.
 */
export function TimeReportPage() {
  const { t, i18n } = useTranslation();
  const today = useToday();
  const [params, setParams] = useSearchParams();
  const period = readPeriod(params.get(PARAM.from), params.get(PARAM.to), today);
  const groupBy =
    TIME_REPORT_GROUPS.find((group) => group === params.get(PARAM.groupBy)) ?? "customer";
  const filters = {
    customerId: params.get(PARAM.customerId) ?? ALL,
    projectId: params.get(PARAM.projectId) ?? ALL,
    userId: params.get(PARAM.userId) ?? ALL,
  };
  const query = new URLSearchParams({
    ...period,
    ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== ALL)),
  });
  const report = useQuery({
    queryKey: [...REPORTS_KEY, "time", query.toString(), groupBy],
    queryFn: () => api<TimeReport>(`/reports/time?${query.toString()}&groupBy=${groupBy}`),
    placeholderData: keepPreviousData,
  });
  const change = (changes: Partial<Record<keyof typeof PARAM, string>>) => {
    setParams(
      (before) => {
        const next = new URLSearchParams(before);
        for (const [key, value] of Object.entries(changes)) {
          const name = PARAM[key as keyof typeof PARAM];
          if (value === ALL) next.delete(name);
          else next.set(name, value);
        }
        return next;
      },
      { replace: true },
    );
  };
  const data = report.data;
  const periodName = params.get("zeitraum") === "own" ? "own" : nameOf(period, today);

  return (
    <div className="flex flex-col gap-6">
      <ReportNav />
      <p className="text-muted-foreground">{t("reports.time.intro")}</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Choice
          label={t("reports.time.period")}
          value={periodName}
          options={PERIODS.map((name) => ({
            value: name,
            label: t(`reports.time.periods.${name}`),
          }))}
          onChange={(name) => {
            if (name !== "own") change(periodOf(name, today));
            setParams(
              (before) => {
                const next = new URLSearchParams(before);
                if (name === "own") next.set("zeitraum", "own");
                else next.delete("zeitraum");
                return next;
              },
              { replace: true },
            );
          }}
        />
        {periodName === "own" ? (
          <>
            <DateFormField
              label={t("reports.time.from")}
              value={period.from}
              max={period.to}
              clearable={false}
              onChange={(value) => {
                if (value) change({ from: value, to: period.to });
              }}
            />
            <DateFormField
              label={t("reports.time.to")}
              value={period.to}
              min={period.from}
              clearable={false}
              onChange={(value) => {
                if (value) change({ from: period.from, to: value });
              }}
            />
          </>
        ) : null}
        <Choice
          label={t("reports.time.groupBy")}
          value={groupBy}
          options={TIME_REPORT_GROUPS.map((group) => ({
            value: group,
            label: t(`reports.time.groups.${group}`),
          }))}
          onChange={(group) => {
            change({ groupBy: group });
          }}
        />
        <Filter
          label={t("reports.time.customer")}
          value={filters.customerId}
          choices={[
            ...(data?.choices.customers ?? []),
            { id: NO_CUSTOMER, name: t("reports.time.noCustomer") },
          ]}
          onChange={(customerId) => {
            change({ customerId });
          }}
        />
        <Filter
          label={t("reports.time.project")}
          value={filters.projectId}
          choices={data?.choices.projects ?? []}
          onChange={(projectId) => {
            change({ projectId });
          }}
        />
        <Filter
          label={t("reports.time.person")}
          value={filters.userId}
          choices={data?.choices.people ?? []}
          onChange={(userId) => {
            change({ userId });
          }}
        />
      </div>
      <FormError message={report.error ? errorMessage(t, report.error) : null} />
      {report.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {data?.entries === 0 ? (
        <EmptyState
          icon={ClockIcon}
          title={t("reports.time.emptyTitle")}
          text={t("reports.time.emptyText")}
        />
      ) : data ? (
        <>
          <Rows report={data} locale={i18n.language} />
          <div className="flex flex-col items-start gap-1.5">
            <Button asChild variant="secondary">
              <a href={`/api/reports/time/export?${query.toString()}`} download>
                <DownloadIcon aria-hidden="true" />
                {t("reports.time.export")}
              </a>
            </Button>
            <p className="text-sm text-muted-foreground">{t("reports.time.exportHint")}</p>
          </div>
        </>
      ) : null}
    </div>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <Select id={id} value={value} options={options} onValueChange={onChange} />
    </div>
  );
}

/** A filter: "Alle" or one of what appears in the period. A choice from a link stays shown. */
function Filter({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: string;
  choices: readonly ReportChoice[];
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const known = value === ALL || choices.some((choice) => choice.id === value);
  return (
    <Choice
      label={label}
      value={value}
      options={[
        { value: ALL, label: t("reports.time.all") },
        ...choices.map((choice) => ({ value: choice.id, label: choice.name })),
        ...(known ? [] : [{ value, label: t("reports.time.notInPeriod") }]),
      ]}
      onChange={onChange}
    />
  );
}

/**
 * The sum and its rows: the name, a bar as long as the share of the largest row, the time and
 * the share in words. Every number stands as text; the bar only repeats it.
 */
function Rows({ report, locale }: { report: TimeReport; locale: string }) {
  const { t } = useTranslation();
  const headingId = useId();
  const most = Math.max(1, ...report.rows.map((row) => row.minutes));
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const month = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const nameOfRow = (row: TimeReport["rows"][number], group: TimeReportGroup): string => {
    if (group === "month") return month.format(new Date(`${row.id ?? ""}-01T00:00:00.000Z`));
    return (
      row.name ?? t(group === "person" ? "reports.time.deletedPerson" : "reports.time.noCustomer")
    );
  };
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-lg font-semibold">
        {t("reports.time.total", { value: formatDuration(report.minutes, t) })}
      </h2>
      <ul className="flex flex-col divide-y rounded-lg border bg-card">
        {report.rows.map((row) => (
          <li key={row.id ?? "none"} className="flex min-h-13 flex-col gap-1.5 px-4 py-2.5">
            <div className="flex items-baseline gap-3">
              <span className="line-clamp-2 min-w-0 flex-1 font-medium break-words hyphens-auto">
                {nameOfRow(row, report.groupBy)}
              </span>
              <span className="font-semibold whitespace-nowrap tabular-nums">
                {formatDuration(row.minutes, t)}
              </span>
            </div>
            <span aria-hidden="true" className="flex h-2">
              <span
                className="rounded-r-sm bg-(--chart-open)"
                style={{ width: `${String((row.minutes / most) * 100)}%` }}
              />
            </span>
            <span className="text-sm text-muted-foreground">
              {t("reports.time.share", {
                share: percent.format(row.minutes / report.minutes),
                count: row.entries,
              })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
