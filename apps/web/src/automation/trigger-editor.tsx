import {
  type ColumnInfo,
  type LabelInfo,
  RULE_DATES,
  RULE_TIME_TRIGGERS,
  RULE_TRIGGER_KINDS,
  TASK_PRIORITIES,
  type UserSummary,
} from "@hakerl/shared";
import { useTranslation } from "react-i18next";

import { Select } from "@/components/ui/select";
import { FormField } from "@/components/form-field";
import { weekdayName } from "@/tasks/recurrence-text";

import { ANY_COLUMN, ANYBODY, daysLimit, newTrigger, type TriggerDraft } from "./trigger-draft";

interface TriggerEditorProps {
  draft: TriggerDraft;
  onChange: (draft: TriggerDraft) => void;
  people: readonly UserSummary[];
  labels: readonly LabelInfo[];
  columns: readonly ColumnInfo[];
  /** Id of the text that says what is missing, if anything. */
  errorId?: string | undefined;
}

/**
 * „Wenn“ (design guide, „Regeln“): the trigger of a rule as a select, and below it what the
 * trigger needs (a label, a person or anybody, a column, a priority, days or a weekday).
 */
export function TriggerEditor({
  draft,
  onChange,
  people,
  labels,
  columns,
  errorId,
}: TriggerEditorProps) {
  const { t, i18n } = useTranslation();
  const invalid = errorId ? true : undefined;
  const choose = (label: string, options: { value: string; label: string }[]) => (
    <Select
      aria-label={label}
      // With a value it is not this field that is at fault but the days beside it (E6).
      aria-invalid={draft.value === "" ? invalid : undefined}
      aria-describedby={draft.value === "" ? errorId : undefined}
      value={draft.value === "" ? null : draft.value}
      placeholder={t("common.choose")}
      options={
        // A person, label or column that is gone still shows, named as such.
        draft.value !== "" && !options.some((option) => option.value === draft.value)
          ? [...options, { value: draft.value, label: t("automation.gone") }]
          : options
      }
      onValueChange={(value) => {
        onChange({ ...draft, value });
      }}
    />
  );
  const days = (label: string) => {
    const limit = daysLimit(draft.kind);
    return (
      <FormField
        label={label}
        type="number"
        inputMode="numeric"
        min={limit?.min}
        max={limit?.max}
        value={draft.number ?? ""}
        aria-invalid={invalid}
        {...(errorId ? { "aria-describedby": errorId } : {})}
        onChange={(event) => {
          onChange({ ...draft, number: event.target.value });
        }}
      />
    );
  };
  const inColumn = () =>
    choose(t("rules.triggerColumn"), [
      { value: ANY_COLUMN, label: t("rules.anyColumn") },
      // What lies in the done column is done: nothing to remind of.
      ...columns
        .filter((column) => !column.done)
        .map((column) => ({ value: column.id, label: column.name })),
    ]);
  const value = () => {
    switch (draft.kind) {
      case "TASK_CREATED":
      case "CHECKED_OFF":
        return null;
      case "LABEL_ADDED":
        return choose(
          t("rules.triggerLabel"),
          labels.map((label) => ({ value: label.id, label: label.name })),
        );
      case "ASSIGNED":
        return choose(t("rules.triggerPerson"), [
          { value: ANYBODY, label: t("rules.anybody") },
          ...people.map((person) => ({ value: person.id, label: person.name })),
        ]);
      case "MOVED_TO_COLUMN":
        return choose(
          t("rules.triggerColumn"),
          columns.map((column) => ({ value: column.id, label: column.name })),
        );
      case "PRIORITY_SET":
        return choose(
          t("rules.triggerPriority"),
          TASK_PRIORITIES.map((priority) => ({
            value: priority,
            label: t(`tasks.priority.${priority}`),
          })),
        );
      case "BEFORE_DATE":
        return (
          <>
            {choose(
              t("rules.triggerDate"),
              RULE_DATES.map((date) => ({ value: date, label: t(`rules.date.${date}`) })),
            )}
            {days(t("rules.daysBefore"))}
          </>
        );
      case "UNCHANGED":
        return (
          <>
            {days(t("rules.daysUnchanged"))}
            {inColumn()}
          </>
        );
      case "WEEKLY":
        return (
          <>
            <Select
              aria-label={t("rules.triggerWeekday")}
              value={draft.number ?? null}
              options={[1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
                value: String(weekday),
                label: weekdayName(weekday, i18n.language),
              }))}
              onValueChange={(number) => {
                onChange({ ...draft, number });
              }}
            />
            {inColumn()}
          </>
        );
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <Select
        data-trigger-kind
        aria-label={t("rules.triggerKind")}
        value={draft.kind}
        options={RULE_TRIGGER_KINDS.map((kind) => ({
          value: kind,
          label: t(`rules.trigger.${kind}`),
        }))}
        onValueChange={(kind) => {
          if (kind !== draft.kind) onChange(newTrigger(kind));
        }}
      />
      {value()}
      {RULE_TIME_TRIGGERS.some((kind) => kind === draft.kind) ? (
        <p className="text-sm text-muted-foreground">{t("rules.timeHint")}</p>
      ) : null}
    </div>
  );
}
