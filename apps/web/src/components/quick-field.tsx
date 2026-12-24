import { ArrowUpIcon, PlusIcon } from "lucide-react";
import type { ReactNode, Ref, SyntheticEvent } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type PasteAt, pasteLinesHandler } from "@/tasks/pasted-lines";

interface QuickFieldProps {
  /** Name of the field for screen readers, e.g. "Neue Aufgabe für heute". */
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  /** Called with Enter. The field stays, with the focus, for the next entry. */
  onSubmit: () => void;
  /** A small control inside the field, at its end: where the new task goes. */
  end?: ReactNode;
  /**
   * Several lines pasted at once (B8): called with the lines instead of pasting them. Without
   * it, or with a single line, the browser pastes as always.
   */
  onPasteLines?: (lines: string[], at: PasteAt) => void;
  ref?: Ref<HTMLInputElement>;
  className?: string;
}

/**
 * The line for something new (design guide, "Eingabezeile"; V34): a plus, a field without a
 * frame of its own, and at the end a small control where one is needed. Enter adds; as soon as
 * something is typed, a button that does the same stands at the end (V71): not everybody
 * expects the Enter key to do it, least of all on a phone.
 */
export function QuickField({
  label,
  placeholder,
  value,
  onChange,
  onSubmit,
  end,
  onPasteLines,
  ref,
  className,
}: QuickFieldProps) {
  const { t } = useTranslation();
  return (
    <form
      // The line for something new may be as wide as its list (V13); the inventory knows it.
      data-quick-field
      className={cn(
        "flex min-h-11 items-center gap-2.5 rounded-lg bg-card pr-1.5 pl-3.5 text-muted-foreground shadow-card inset-ring inset-ring-track transition-shadow duration-(--dur-state) focus-within:inset-ring-2 focus-within:inset-ring-primary",
        className,
      )}
      onSubmit={(event: SyntheticEvent) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <PlusIcon aria-hidden="true" className="size-4.5 shrink-0" />
      <input
        ref={ref}
        aria-label={label}
        placeholder={placeholder}
        autoComplete="off"
        maxLength={300}
        // The frame of the line shows the focus; the field itself has none of its own.
        className="min-h-11 min-w-0 flex-1 bg-transparent text-ellipsis text-foreground outline-none placeholder:text-muted-foreground"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        {...(onPasteLines ? { onPaste: pasteLinesHandler(onPasteLines) } : {})}
      />
      {end}
      {value.trim() === "" ? null : (
        <Button
          type="submit"
          className="shrink-0 max-md:size-9 max-md:px-0 max-md:before:-inset-1"
          // The field keeps the focus, and a phone its keyboard, for the next entry.
          onPointerDown={(event) => {
            event.preventDefault();
          }}
        >
          <ArrowUpIcon aria-hidden="true" className="size-4.5 md:hidden" />
          <span className="max-md:sr-only">{t("quickAdd.submit")}</span>
        </Button>
      )}
    </form>
  );
}
