import { z } from "zod";

import { calendarDateSchema } from "./due.js";

/**
 * Own fields of a project (A15, spec 4.19): a text, a number, a choice or a day that
 * every task of the project can have. A field belongs to one project; its kind stays.
 */
export const FIELD_KINDS = ["TEXT", "NUMBER", "CHOICE", "DATE"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

/** The most fields of one project. */
export const FIELDS_PER_PROJECT = 20;
/** The most values of one choice. */
export const FIELD_OPTIONS_MAX = 50;
export const FIELD_NAME_MAX = 60;
export const FIELD_TEXT_MAX = 500;
/** A number lies between minus and plus this, with at most four places after the comma. */
export const FIELD_NUMBER_LIMIT = 1_000_000_000;

/** One value of a choice. */
export interface FieldOption {
  readonly id: string;
  readonly name: string;
}

/** A field of a project, as the settings and the task show it. */
export interface ProjectFieldInfo {
  readonly id: string;
  readonly name: string;
  readonly kind: FieldKind;
  /** The values of a choice in their order; empty for the other kinds. */
  readonly options: readonly FieldOption[];
  /** How many tasks have a value: the question before deleting names it. */
  readonly used: number;
}

const fieldNameSchema = z.string().trim().min(1).max(FIELD_NAME_MAX);

/** Names that differ only in the case of letters are the same name. */
const distinct = (names: readonly string[]) =>
  new Set(names.map((name) => name.toLocaleLowerCase("de"))).size === names.length;

/** Body of POST /api/projects/:id/fields. A choice starts with at least one value. */
export const createFieldRequestSchema = z
  .strictObject({
    name: fieldNameSchema,
    kind: z.enum(FIELD_KINDS),
    options: z.array(fieldNameSchema).max(FIELD_OPTIONS_MAX).optional(),
  })
  .refine((input) => input.kind !== "CHOICE" || (input.options?.length ?? 0) > 0, {
    error: "A choice needs at least one value",
    path: ["options"],
  })
  .refine((input) => input.kind === "CHOICE" || input.options === undefined, {
    error: "Only a choice has values",
    path: ["options"],
  })
  .refine((input) => distinct(input.options ?? []), {
    error: "Two values have the same name",
    path: ["options"],
  });
export type CreateFieldRequest = z.infer<typeof createFieldRequestSchema>;

/**
 * Body of PATCH /api/fields/:id. `options` is the whole new list of a choice: values with an
 * id stay (and may be renamed), values without one are new, values left out are deleted along
 * with every task's choice of them.
 */
export const updateFieldRequestSchema = z
  .strictObject({
    name: fieldNameSchema.optional(),
    options: z
      .array(z.strictObject({ id: z.uuid().optional(), name: fieldNameSchema }))
      .min(1)
      .max(FIELD_OPTIONS_MAX)
      .optional(),
  })
  .refine((input) => distinct((input.options ?? []).map((option) => option.name)), {
    error: "Two values have the same name",
    path: ["options"],
  });
export type UpdateFieldRequest = z.infer<typeof updateFieldRequestSchema>;

/** Body of PUT /api/projects/:id/fields/order: every field of the project, in the new order. */
export const fieldOrderRequestSchema = z.strictObject({
  ids: z.array(z.uuid()).max(FIELDS_PER_PROJECT),
});
export type FieldOrderRequest = z.infer<typeof fieldOrderRequestSchema>;

/** The value of a field at a task: by kind a text, a number, the id of a value, or a day. */
export type FieldValue = string | number;

/** One value as PATCH /api/tasks/:id takes it; null takes it away. */
export const fieldValueSchema = z.union([
  z.string().max(FIELD_TEXT_MAX),
  z.number().min(-FIELD_NUMBER_LIMIT).max(FIELD_NUMBER_LIMIT),
  z.null(),
]);

/** Checks a value against the kind of its field; returns what is stored, or null for wrong. */
export function fieldValueFor(
  field: { readonly kind: FieldKind; readonly options: readonly FieldOption[] },
  value: string | number,
): FieldValue | null {
  switch (field.kind) {
    case "TEXT": {
      if (typeof value !== "string") return null;
      const text = value.trim();
      return text === "" || text.length > FIELD_TEXT_MAX ? null : text;
    }
    case "NUMBER": {
      if (typeof value !== "number" || !Number.isFinite(value)) return null;
      if (Math.abs(value) > FIELD_NUMBER_LIMIT) return null;
      return Math.round(value * 10_000) / 10_000;
    }
    case "CHOICE":
      return typeof value === "string" && field.options.some((option) => option.id === value)
        ? value
        : null;
    case "DATE":
      return typeof value === "string" && calendarDateSchema.safeParse(value).success
        ? value
        : null;
  }
}
