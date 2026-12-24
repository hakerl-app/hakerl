import {
  datePatterns,
  RECURRENCE_MAX_INTERVAL,
  RECURRENCE_MODES,
  RECURRENCE_UNITS,
  type RecurrenceMode,
  type RecurrenceRule,
  type RecurrenceUnit,
  type TaskDetails,
} from "@hakerl/shared";
import { RepeatIcon } from "lucide-react";
import { type SyntheticEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { DateFormField } from "@/components/date-form-field";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";

import { useUpdateTask } from "./queries";
import { describeRecurrence, formatDay, monthName, weekdayName } from "./recurrence-text";
import { TaskLink } from "./task-link";
import { Checkbox, Radio } from "@/components/ui/checkbox";

type MonthChoice = "DAY" | "NTH" | "LAST";
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

const toMode = (value: string): RecurrenceMode =>
  RECURRENCE_MODES.find((mode) => mode === value) ?? "SCHEDULE";

/** Which choice of "day of the month" a stored rule stands for. */
function monthChoiceOf(rule: RecurrenceRule | null): MonthChoice {
  if (rule?.monthly?.kind !== "NTH_WEEKDAY") return "DAY";
  return rule.monthly.nth === -1 ? "LAST" : "NTH";
}

/**
 * Repetition of a task (A5, spec 4.2). The details of a schedule (weekday, day of
 * the month, day of the year) are offered from the due date: a task due on Tuesday 8 December
 * can repeat "on the 8th", "on the second Tuesday" or every year "on 8 December".
 */
export function RecurrenceForm({ task, canEdit }: { task: TaskDetails; canEdit: boolean }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const update = useUpdateTask(task.id);
  const rule = task.recurrence;
  const [unit, setUnit] = useState<RecurrenceUnit | "NONE">(rule?.unit ?? "NONE");
  const [interval, setInterval] = useState(String(rule?.interval ?? 1));
  const [mode, setMode] = useState<RecurrenceMode>(rule?.mode ?? "SCHEDULE");
  const [weekdays, setWeekdays] = useState<readonly number[] | null>(rule?.weekdays ?? null);
  const [monthChoice, setMonthChoice] = useState<MonthChoice>(monthChoiceOf(rule));
  const [endDate, setEndDate] = useState(rule?.endDate ?? "");
  const ids = { unit: useId(), interval: useId(), mode: useId() };

  const due = task.dueDate ? datePatterns(task.dueDate) : null;
  const every = Number(interval);
  const validInterval = Number.isInteger(every) && every >= 1 && every <= RECURRENCE_MAX_INTERVAL;
  // Without a choice of its own, a weekly task repeats on the weekday it is due.
  const chosenWeekdays = weekdays ?? (due ? [due.weekday] : []);

  const build = (): RecurrenceRule | null => {
    if (unit === "NONE" || !due || !validInterval) return null;
    const base = { unit, interval: every, mode, endDate: endDate || null };
    if (mode === "COMPLETION" || unit === "DAY") return base;
    if (unit === "WEEK") return { ...base, weekdays: [...chosenWeekdays].sort((a, b) => a - b) };
    if (unit === "YEAR") return { ...base, yearly: { month: due.month, day: due.dayOfMonth } };
    return {
      ...base,
      monthly:
        monthChoice === "DAY"
          ? { kind: "DAY", day: due.dayOfMonth }
          : {
              kind: "NTH_WEEKDAY",
              nth: monthChoice === "LAST" ? -1 : (Math.min(due.nth, 4) as 1 | 2 | 3 | 4),
              weekday: due.weekday,
            },
    };
  };

  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    const next = build();
    if (unit !== "NONE" && !next) return;
    update.mutate({ id: task.id, changes: { recurrence: next } });
  };

  const summary = (
    <p className="flex items-center gap-2">
      {rule ? (
        <>
          <RepeatIcon aria-hidden="true" className="size-4.5 shrink-0" />
          {describeRecurrence(t, rule, locale)}
        </>
      ) : (
        <span className="text-muted-foreground">{t("tasks.recurrence.none")}</span>
      )}
    </p>
  );
  const next = task.nextTask ? (
    <p>
      <TaskLink
        taskId={task.nextTask.id}
        className="inline-flex min-h-11 items-center rounded-md font-medium text-secondary-foreground"
      >
        {task.nextTask.dueDate
          ? t("tasks.recurrence.nextDue", { date: formatDay(task.nextTask.dueDate, locale) })
          : t("tasks.recurrence.next")}
      </TaskLink>
    </p>
  ) : null;

  if (!canEdit) {
    return (
      <div className="flex flex-col gap-2">
        {summary}
        {next}
      </div>
    );
  }
  if (!due) {
    return (
      <div className="flex flex-col gap-2">
        {next}
        <p className="text-muted-foreground">{t("tasks.recurrence.needsDue")}</p>
      </div>
    );
  }

  const schedule = mode === "SCHEDULE";
  const radio = "flex min-h-11 cursor-pointer items-center gap-2";
  return (
    <form className="flex flex-col gap-3" onSubmit={onSubmit} noValidate>
      <FormError message={update.error ? errorMessage(t, update.error) : null} />
      {summary}
      {next}
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={ids.unit} className="field-label">
            {t("tasks.recurrence.unit")}
          </label>
          <Select
            id={ids.unit}
            className="w-auto min-w-36"
            value={unit}
            onValueChange={setUnit}
            options={(["NONE", ...RECURRENCE_UNITS] as const).map((value) => ({
              value,
              label: t(`tasks.recurrence.units.${value}`),
            }))}
          />
        </div>
        {unit === "NONE" ? null : (
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.interval} className="field-label">
              {t("tasks.recurrence.interval")}
            </label>
            <span className="flex items-center gap-2">
              <Input
                id={ids.interval}
                type="number"
                inputMode="numeric"
                min={1}
                max={RECURRENCE_MAX_INTERVAL}
                className="w-24"
                aria-invalid={!validInterval}
                value={interval}
                onChange={(event) => {
                  setInterval(event.target.value);
                }}
              />
              <span>
                {t(`tasks.recurrence.intervalUnit.${unit}`, { count: validInterval ? every : 2 })}
              </span>
            </span>
          </div>
        )}
      </div>

      {unit === "NONE" ? null : (
        <>
          <fieldset>
            <legend className="field-label">{t("tasks.recurrence.mode")}</legend>
            <div className="flex flex-wrap gap-x-4">
              {RECURRENCE_MODES.map((value) => (
                <label key={value} className={radio}>
                  <Radio
                    name={ids.mode}
                    value={value}
                    checked={mode === value}
                    onChange={(event) => {
                      setMode(toMode(event.target.value));
                    }}
                  />
                  {t(`tasks.recurrence.modes.${value}`)}
                </label>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              {t(`tasks.recurrence.modeHints.${mode}`)}
            </p>
          </fieldset>

          {schedule && unit === "WEEK" ? (
            <fieldset>
              <legend className="field-label">{t("tasks.recurrence.weekdays")}</legend>
              <div className="flex flex-wrap gap-x-4">
                {WEEKDAYS.map((weekday) => (
                  <label key={weekday} className={radio}>
                    <Checkbox
                      checked={chosenWeekdays.includes(weekday)}
                      onChange={(event) => {
                        setWeekdays(
                          event.target.checked
                            ? [...chosenWeekdays, weekday]
                            : chosenWeekdays.filter((other) => other !== weekday),
                        );
                      }}
                    />
                    {weekdayName(weekday, locale)}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}

          {schedule && unit === "MONTH" ? (
            <fieldset>
              <legend className="field-label">{t("tasks.recurrence.inMonth")}</legend>
              <div className="flex flex-col">
                {(
                  [
                    ["DAY", t("tasks.recurrence.monthDay", { day: due.dayOfMonth })],
                    due.nth <= 4
                      ? [
                          "NTH",
                          t("tasks.recurrence.monthNth", {
                            nth: t(`tasks.recurrence.nth.${Math.min(due.nth, 4) as 1 | 2 | 3 | 4}`),
                            weekday: weekdayName(due.weekday, locale),
                          }),
                        ]
                      : null,
                    due.lastOfMonth
                      ? [
                          "LAST",
                          t("tasks.recurrence.monthNth", {
                            nth: t("tasks.recurrence.nth.-1"),
                            weekday: weekdayName(due.weekday, locale),
                          }),
                        ]
                      : null,
                  ] as ([MonthChoice, string] | null)[]
                ).map((entry) =>
                  entry ? (
                    <label key={entry[0]} className={radio}>
                      <Radio
                        name={`${ids.mode}-month`}
                        checked={monthChoice === entry[0]}
                        onChange={() => {
                          setMonthChoice(entry[0]);
                        }}
                      />
                      {entry[1]}
                    </label>
                  ) : null,
                )}
              </div>
            </fieldset>
          ) : null}

          {schedule && unit === "YEAR" ? (
            <p className="text-muted-foreground">
              {t("tasks.recurrence.yearDay", {
                day: due.dayOfMonth,
                month: monthName(due.month, locale),
              })}
            </p>
          ) : null}

          <div className="w-56 max-w-full">
            <DateFormField
              label={t("tasks.recurrence.endDate")}
              value={endDate}
              onChange={setEndDate}
            />
          </div>
        </>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="secondary"
          disabled={
            update.isPending ||
            (unit === "NONE" && rule === null) ||
            (unit !== "NONE" && !validInterval) ||
            (unit === "WEEK" && schedule && chosenWeekdays.length === 0)
          }
        >
          {t(unit === "NONE" ? "tasks.recurrence.remove" : "tasks.recurrence.save")}
        </Button>
      </div>
    </form>
  );
}
