import type { ProjectFieldInfo, TaskSummary } from "@hakerl/shared";
import type { TFunction } from "i18next";

import { formatDuration } from "@/lib/duration";
import { fieldValueText } from "@/tasks/field-value-text";

import { fieldIdOf, isFieldColumn, type ShownColumn, sumOf } from "./table-columns";

/** The head of a column: its name, or the name of the own field (A15). */
export function columnLabel(
  column: ShownColumn,
  fields: readonly ProjectFieldInfo[],
  t: TFunction,
): string {
  if (!isFieldColumn(column)) return t(`board.table.head.${column}`);
  return fields.find((field) => field.id === fieldIdOf(column))?.name ?? "";
}

/** The value of an own field at a task in words, or "" without one. */
export function fieldCellText(
  task: TaskSummary,
  column: ShownColumn,
  fields: readonly ProjectFieldInfo[],
  language: string,
): string {
  if (!isFieldColumn(column)) return "";
  const field = fields.find((entry) => entry.id === fieldIdOf(column));
  const value = task.fields?.[fieldIdOf(column)];
  return field && value !== undefined ? fieldValueText(field, value, language) : "";
}

/** The sum below a column: a duration for the times, a number for fields with numbers. */
export function sumText(
  rows: readonly TaskSummary[],
  column: ShownColumn,
  t: TFunction,
  language: string,
): string {
  const sum = sumOf(rows, column);
  return isFieldColumn(column)
    ? new Intl.NumberFormat(language, { maximumFractionDigits: 4 }).format(sum)
    : formatDuration(sum, t);
}
