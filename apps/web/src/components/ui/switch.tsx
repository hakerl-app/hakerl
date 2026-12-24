import { type ComponentProps, type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

interface SwitchProps extends Omit<ComponentProps<"button">, "onChange" | "role" | "type"> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /**
   * A change is on its way: the switch waits, but keeps the keyboard focus. Switched off for
   * good (disabled) it would drop the focus.
   */
  busy?: boolean;
}

/**
 * The switch (design guide, "Gestaltung 2"): for everything that takes effect at once. The
 * state stands next to it as a word, "An" or "Aus", so that it does not hang on colour alone.
 * Its touch area reaches beyond the form to 44px.
 */
function Switch({ checked, onCheckedChange, busy = false, className, ...props }: SwitchProps) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex shrink-0 items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-disabled={busy || undefined}
        className={cn(
          "relative inline-block h-6 w-10 shrink-0 rounded-full bg-track transition-colors duration-(--dur-open) ease-soft",
          "before:absolute before:-inset-x-1.5 before:-inset-y-2.5",
          "after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-background after:transition-transform after:duration-(--dur-open) after:ease-soft",
          "aria-checked:bg-primary aria-checked:after:translate-x-4 aria-checked:after:bg-primary-foreground",
          "disabled:cursor-not-allowed disabled:opacity-60",
          className,
        )}
        onClick={() => {
          if (!busy) onCheckedChange(!checked);
        }}
        {...props}
      />
      <span aria-hidden="true" className="min-w-7 text-sm text-muted-foreground">
        {t(checked ? "common.on" : "common.off")}
      </span>
    </span>
  );
}

interface SwitchRowProps extends Omit<SwitchProps, "aria-labelledby" | "aria-describedby" | "id"> {
  /** What the switch switches. A click on these words works the switch as well. */
  label: ReactNode;
  /** One sentence below the name. */
  description?: ReactNode;
  /** Classes of the whole row. */
  rowClassName?: string;
}

/** A switch with its name on the left: the row every setting that takes effect at once uses. */
function SwitchRow({ label, description, rowClassName, ...props }: SwitchRowProps) {
  const id = useId();
  const descriptionId = `${id}-about`;
  return (
    <div className={cn("flex min-h-11 items-center gap-4", rowClassName)}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="cursor-pointer font-medium">
          {label}
        </label>
        {description ? (
          <span id={descriptionId} className="text-sm text-muted-foreground">
            {description}
          </span>
        ) : null}
      </div>
      <Switch id={id} aria-describedby={description ? descriptionId : undefined} {...props} />
    </div>
  );
}

export { Switch, SwitchRow };
