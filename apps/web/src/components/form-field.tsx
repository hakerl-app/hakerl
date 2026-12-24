import { type ComponentProps, useId } from "react";

import { Input } from "@/components/ui/input";

interface FormFieldProps extends ComponentProps<"input"> {
  label: string;
  /** Helpful sentence below the field. */
  hint?: string | undefined;
  /** Error sentence; marks the field invalid and is announced to screen readers. */
  error?: string | undefined;
}

/** Label, input, hint and error wired together for assistive technology. */
export function FormField({ label, hint, error, id, ...props }: FormFieldProps) {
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
      <Input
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
