import {
  FIELD_TEXT_MAX,
  type FieldValue,
  type ProjectFieldInfo,
  type TaskDetails,
} from "@hakerl/shared";
import { CalendarIcon, HashIcon, ListChecksIcon, type LucideIcon, TextIcon } from "lucide-react";
import { type SyntheticEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { DateFormField } from "@/components/date-form-field";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";

import { DetailLine, DetailPopup } from "./detail-row";
import { useUpdateTask } from "./queries";
import { fieldValueText } from "./field-value-text";

const ICON: Record<ProjectFieldInfo["kind"], LucideIcon> = {
  TEXT: TextIcon,
  NUMBER: HashIcon,
  CHOICE: ListChecksIcon,
  DATE: CalendarIcon,
};

/** A number as people type it: a comma or a point before the decimals, no thousands marks. */
function readNumber(text: string): number | null {
  const plain = text.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(plain)) return null;
  const value = Number(plain);
  return Number.isFinite(value) ? value : null;
}

/**
 * One own field of the task's project as a detail of the task (A15): a row with the name of
 * the field and its value, whose popup sets or clears it. Readers see the row once there is a
 * value.
 */
export function OwnFieldDetail({
  task,
  field,
  canEdit,
}: {
  task: TaskDetails;
  field: ProjectFieldInfo;
  canEdit: boolean;
}) {
  const { i18n } = useTranslation();
  const value = task.fields?.[field.id];
  const text = value === undefined ? "" : fieldValueText(field, value, i18n.language);
  const icon = ICON[field.kind];
  if (!canEdit) {
    return (
      <DetailLine icon={icon} label={field.name}>
        {text}
      </DetailLine>
    );
  }
  return (
    <DetailPopup
      icon={icon}
      label={field.name}
      addLabel={field.name}
      set={value !== undefined}
      value={text}
      // Saved or cleared: the popup closes and the row says what is stored.
      closeWhen={JSON.stringify(value ?? null)}
    >
      <ValueForm task={task} field={field} value={value} />
    </DetailPopup>
  );
}

function ValueForm({
  task,
  field,
  value,
}: {
  task: TaskDetails;
  field: ProjectFieldInfo;
  value: FieldValue | undefined;
}) {
  const { t, i18n } = useTranslation();
  const update = useUpdateTask(task.id);
  const [text, setText] = useState(() =>
    value === undefined
      ? ""
      : field.kind === "NUMBER"
        ? String(value).replace(".", i18n.language.startsWith("de") ? "," : ".")
        : String(value),
  );
  const [wrong, setWrong] = useState(false);
  const save = (next: FieldValue | null) => {
    update.mutate({ id: task.id, changes: { fields: { [field.id]: next } } });
  };
  const clear =
    value === undefined ? null : (
      <Button
        type="button"
        variant="plain"
        tone="danger"
        onClick={() => {
          save(null);
        }}
      >
        {t("tasks.ownField.remove")}
      </Button>
    );
  const error = <FormError message={update.error ? errorMessage(t, update.error) : null} />;

  if (field.kind === "CHOICE") {
    return (
      <div className="flex flex-col gap-2">
        <Select
          aria-label={field.name}
          value={typeof value === "string" ? value : null}
          placeholder={t("tasks.ownField.choose")}
          onValueChange={(next) => {
            save(next);
          }}
          options={field.options.map((option) => ({ value: option.id, label: option.name }))}
        />
        {error}
        {clear ? <div>{clear}</div> : null}
      </div>
    );
  }
  if (field.kind === "DATE") {
    return (
      <div className="flex flex-col gap-2">
        <DateFormField
          label={field.name}
          value={typeof value === "string" ? value : ""}
          clearable={false}
          onChange={(date) => {
            if (date) save(date);
          }}
        />
        {error}
        {clear ? <div>{clear}</div> : null}
      </div>
    );
  }
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (field.kind === "NUMBER") {
      const number = readNumber(text);
      setWrong(number === null);
      if (number !== null) save(number);
      return;
    }
    const trimmed = text.trim();
    if (trimmed === "") save(null);
    else save(trimmed);
  };
  return (
    <form aria-label={field.name} className="flex flex-col gap-2" noValidate onSubmit={submit}>
      <FormField
        label={field.name}
        value={text}
        autoComplete="off"
        maxLength={field.kind === "TEXT" ? FIELD_TEXT_MAX : 24}
        inputMode={field.kind === "NUMBER" ? "decimal" : undefined}
        error={wrong ? t("tasks.ownField.notANumber") : undefined}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
      {error}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" loading={update.isPending}>
          {t("common.save")}
        </Button>
        {clear}
      </div>
    </form>
  );
}
