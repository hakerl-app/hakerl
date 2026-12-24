import type { FieldValue, ProjectFieldInfo } from "@hakerl/shared";

import { formatDay } from "./recurrence-text";

/** A value in words: a number in the way of the language, a day, the name of a value. */
export function fieldValueText(
  field: ProjectFieldInfo,
  value: FieldValue,
  language: string,
): string {
  switch (field.kind) {
    case "NUMBER":
      return new Intl.NumberFormat(language, { maximumFractionDigits: 4 }).format(Number(value));
    case "DATE":
      return formatDay(String(value), language);
    case "CHOICE":
      return field.options.find((option) => option.id === value)?.name ?? "";
    case "TEXT":
      return String(value);
  }
}
