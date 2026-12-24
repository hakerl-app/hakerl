import type { FieldKind, FieldOption, FieldValue } from "@hakerl/shared";

import type { Prisma } from "../generated/prisma/client.js";

/** The values of a choice as stored: a list of `{ id, name }`; anything else counts as none. */
export function optionsOf(value: unknown): FieldOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return [];
    const { id, name } = entry as Record<string, unknown>;
    return typeof id === "string" && typeof name === "string" ? [{ id, name }] : [];
  });
}

/** What a task loads of its own field values (A15), with the field for words and moves. */
export const forFieldValues = {
  select: {
    fieldId: true,
    text: true,
    number: true,
    date: true,
    optionId: true,
    field: { select: { name: true, kind: true, options: true, projectId: true } },
  },
} satisfies Prisma.Task$fieldValuesArgs;

export type StoredValue = Prisma.TaskFieldValueGetPayload<typeof forFieldValues>;

/** The value as the API gives it: a text, a number, the id of a value of a choice, or a day. */
export function valueOf(
  row: Pick<StoredValue, "text" | "number" | "date" | "optionId">,
): FieldValue | null {
  if (row.text !== null) return row.text;
  if (row.number !== null) return Number(row.number.toString());
  if (row.date !== null) return row.date.toISOString().slice(0, 10);
  return row.optionId;
}

/** The values of a task by the id of the field. */
export function valuesOf(rows: readonly StoredValue[]): Record<string, FieldValue> {
  const values: Record<string, FieldValue> = {};
  for (const row of rows) {
    const value = valueOf(row);
    if (value !== null) values[row.fieldId] = value;
  }
  return values;
}

/** The value in the words of the history: the name of a value of a choice, else the value. */
export function wordsOf(row: StoredValue): FieldValue | null {
  if (row.optionId !== null) {
    return optionsOf(row.field.options).find((option) => option.id === row.optionId)?.name ?? null;
  }
  return valueOf(row);
}

/** The columns of a value of the given kind, for writing it. */
export function columnsOf(kind: FieldKind, value: FieldValue) {
  return {
    text: kind === "TEXT" ? String(value) : null,
    number: kind === "NUMBER" ? Number(value) : null,
    date: kind === "DATE" ? new Date(`${String(value)}T00:00:00.000Z`) : null,
    optionId: kind === "CHOICE" ? String(value) : null,
  };
}

interface TargetField {
  readonly id: string;
  readonly name: string;
  readonly kind: FieldKind;
  readonly options: unknown;
}

/**
 * The values that go along when a task moves to another project (A15): to the field of the
 * same name (any case) and kind; a choice only to a value of the same name. The rest stays
 * behind.
 */
export function carriedValues(
  values: readonly StoredValue[],
  targets: readonly TargetField[],
): { fieldId: string; columns: ReturnType<typeof columnsOf> }[] {
  const key = (name: string) => name.toLocaleLowerCase("de");
  return values.flatMap((row) => {
    const target = targets.find(
      (field) => key(field.name) === key(row.field.name) && field.kind === row.field.kind,
    );
    if (!target) return [];
    if (row.field.kind === "CHOICE") {
      const name = wordsOf(row);
      const option = optionsOf(target.options).find(
        (entry) => typeof name === "string" && key(entry.name) === key(name),
      );
      return option ? [{ fieldId: target.id, columns: columnsOf("CHOICE", option.id) }] : [];
    }
    const value = valueOf(row);
    return value === null
      ? []
      : [{ fieldId: target.id, columns: columnsOf(row.field.kind, value) }];
  });
}
