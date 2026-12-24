import { type ComponentProps, useId } from "react";

import { DateField } from "@/components/ui/date-field";

interface DateFormFieldProps extends ComponentProps<typeof DateField> {
  label: string;
  /** Helpful sentence below the field. */
  hint?: string | undefined;
  /** Error sentence; marks the field invalid and is announced to screen readers. */
  error?: string | undefined;
}

/** Label, date field, hint and error wired together, like FormField for a text field. */
export function DateFormField({ label, hint, error, id, ...props }: DateFormFieldProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  // An error takes the place of the help below the field.
  const describedBy = error ? errorId : hint ? hintId : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={fieldId} className="field-label">
        {label}
      </label>
      <DateField
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...props}
      />
      {error ? (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
