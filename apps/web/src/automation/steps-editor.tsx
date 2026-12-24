import {
  AUTOMATION_ACTION_KINDS,
  AUTOMATION_COMMENT_MAX,
  AUTOMATION_DUE_DAYS_MAX,
  type ColumnInfo,
  type LabelInfo,
  TASK_PRIORITIES,
  type UserSummary,
} from "@hakerl/shared";
import { PlusIcon, XIcon } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";

import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

import { newStep, type StepDraft } from "./step-draft";

interface StepsEditorProps {
  steps: readonly StepDraft[];
  onChange: (steps: StepDraft[]) => void;
  /** The most steps of the list. */
  max: number;
  people: readonly UserSummary[];
  labels: readonly LabelInfo[];
  columns: readonly ColumnInfo[];
  /** What is wrong with each step, at its place in the list. */
  errors?: readonly (string | undefined)[];
}

/**
 * „Aktionen“ (design guide): the steps of a button or a rule, one box each with its number,
 * the kind as a select and below it what the kind needs. „Schritt hinzufügen“ adds one; the
 * X takes one away. A new step gets the focus.
 */
export function StepsEditor({
  steps,
  onChange,
  max,
  people,
  labels,
  columns,
  errors = [],
}: StepsEditorProps) {
  const { t } = useTranslation();
  const id = useId();
  const list = useRef<HTMLOListElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const count = useRef(steps.length);
  useEffect(() => {
    // A step was added: the keyboard goes to its kind.
    if (steps.length > count.current) {
      list.current
        ?.querySelector<HTMLElement>("li:last-child [data-step-kind]")
        ?.focus({ preventScroll: false });
    }
    count.current = steps.length;
  }, [steps.length]);

  const change = (index: number, draft: StepDraft) => {
    onChange(steps.map((step, place) => (place === index ? draft : step)));
  };
  const kinds = AUTOMATION_ACTION_KINDS.map((kind) => ({
    value: kind,
    label: t(`automation.kind.${kind}`),
  }));

  return (
    <div className="flex flex-col gap-3">
      <ol ref={list} className="flex flex-col gap-3" aria-label={t("automation.steps")}>
        {steps.map((step, index) => {
          const number = index + 1;
          const error = errors[index];
          const errorId = `${id}-${String(index)}-error`;
          const described = error ? errorId : undefined;
          return (
            <li
              key={index}
              data-step
              className="flex flex-col gap-2 rounded-lg border bg-card p-3"
              aria-labelledby={`${id}-${String(index)}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span id={`${id}-${String(index)}`} className="field-label">
                  {t("automation.stepN", { number })}
                </span>
                {steps.length > 1 ? (
                  <Button
                    type="button"
                    variant="icon"
                    aria-label={t("automation.removeStep", { number })}
                    onClick={() => {
                      onChange(steps.filter((_, place) => place !== index));
                      // The step and its button go: the keyboard waits at "Schritt hinzufügen".
                      addButton.current?.focus();
                    }}
                  >
                    <XIcon aria-hidden="true" />
                  </Button>
                ) : null}
              </div>
              <Select
                data-step-kind
                aria-label={t("automation.kindOf", { number })}
                value={step.kind}
                options={kinds}
                onValueChange={(kind) => {
                  if (kind !== step.kind) change(index, newStep(kind));
                }}
              />
              <StepValue
                step={step}
                number={number}
                people={people}
                labels={labels}
                columns={columns}
                describedBy={described}
                onChange={(value) => {
                  change(index, { ...step, value });
                }}
              />
              {error ? (
                <p id={errorId} className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>
      {steps.length < max ? (
        <div>
          <Button
            ref={addButton}
            type="button"
            variant="secondary"
            onClick={() => {
              onChange([...steps, newStep()]);
            }}
          >
            <PlusIcon aria-hidden="true" />
            {t("automation.addStep")}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("automation.stepsFull", { max })}</p>
      )}
    </div>
  );
}

/** What one kind of step needs: a choice, a number of days or a text; a check-off nothing. */
function StepValue({
  step,
  number,
  people,
  labels,
  columns,
  describedBy,
  onChange,
}: {
  step: StepDraft;
  number: number;
  people: readonly UserSummary[];
  labels: readonly LabelInfo[];
  columns: readonly ColumnInfo[];
  describedBy: string | undefined;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const invalid = describedBy ? true : undefined;
  const choose = (label: string, options: { value: string; label: string }[]) => (
    <Select
      aria-label={label}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      value={step.value === "" ? null : step.value}
      placeholder={t("common.choose")}
      options={
        // A person, label or column that is gone still shows, named as such.
        step.value !== "" && !options.some((option) => option.value === step.value)
          ? [...options, { value: step.value, label: t("automation.gone") }]
          : options
      }
      onValueChange={onChange}
    />
  );
  switch (step.kind) {
    case "ASSIGN":
      return choose(
        t("automation.personOf", { number }),
        people.map((person) => ({ value: person.id, label: person.name })),
      );
    case "ADD_LABEL":
    case "REMOVE_LABEL":
      return choose(
        t("automation.labelOf", { number }),
        labels.map((label) => ({ value: label.id, label: label.name })),
      );
    case "SET_PRIORITY":
      return choose(
        t("automation.priorityOf", { number }),
        TASK_PRIORITIES.map((priority) => ({
          value: priority,
          label: t(`tasks.priority.${priority}`),
        })),
      );
    case "MOVE_TO_COLUMN":
      return choose(
        t("automation.columnOf", { number }),
        columns.map((column) => ({ value: column.id, label: column.name })),
      );
    case "SET_DUE":
      return (
        <FormField
          label={t("automation.days")}
          hint={t("automation.daysHint")}
          type="number"
          inputMode="numeric"
          min={0}
          max={AUTOMATION_DUE_DAYS_MAX}
          value={step.value}
          aria-invalid={invalid}
          {...(describedBy ? { "aria-describedby": describedBy } : {})}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      );
    case "CHECK_OFF":
      return <p className="text-sm text-muted-foreground">{t("automation.checkOffHint")}</p>;
    case "COMMENT":
      return (
        <Textarea
          aria-label={t("automation.commentOf", { number })}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          rows={3}
          maxLength={AUTOMATION_COMMENT_MAX}
          value={step.value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      );
  }
}
