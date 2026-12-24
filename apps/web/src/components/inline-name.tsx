import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { SavedHint } from "@/components/saved-hint";
import { Input } from "@/components/ui/input";
import { useSavedHint } from "@/lib/use-saved-hint";
import { cn } from "@/lib/utils";

interface InlineNameProps {
  /** The name as it is stored. */
  value: string;
  /** Name of the button at rest for screen readers, e.g. "Name ändern: Team Technik". */
  label: string;
  /** Name of the field while the name is edited, e.g. "Name von Team Technik". */
  fieldLabel: string;
  /**
   * Stores the new name. Called only for a name that is not empty and not the old one. Its
   * promise says how it went: "Gespeichert" after it, or the reason at the name (V11).
   */
  onSave: (name: string) => Promise<unknown>;
  maxLength?: number;
  /** Shown after the name at rest, e.g. "(du)". */
  after?: ReactNode;
  className?: string;
}

/**
 * A name that is changed right in its row (V12): a click turns it into a field with the whole
 * name marked. Enter and leaving the field save; Escape gives the change up. An empty or
 * unchanged name saves nothing. The focus goes back to the name afterwards.
 */
export function InlineName({
  value,
  label,
  fieldLabel,
  onSave,
  maxLength = 120,
  after,
  className,
}: InlineNameProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(value);
  const saved = useSavedHint();
  const [problem, setProblem] = useState<string | null>(null);
  const problemId = useId();
  const field = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // How the field was closed: with a key the focus goes back to the name; when the field
  // was left, the focus is where the user went.
  const backToName = useRef(false);
  const done = useRef(false);
  useEffect(() => {
    if (editing) {
      field.current?.focus();
      field.current?.select();
    } else if (backToName.current) {
      backToName.current = false;
      button.current?.focus();
    }
  }, [editing]);

  const end = (how: "key" | "left", save: boolean) => {
    // Once only: the field loses the focus when it goes away, and must not save again.
    if (done.current) return;
    done.current = true;
    const wanted = name.trim();
    if (save && wanted && wanted !== value) {
      setProblem(null);
      onSave(wanted).then(saved.flash, (error: unknown) => {
        // The stored name stands again; why the new one was not taken stands at it.
        setProblem(errorMessage(t, error));
      });
    }
    backToName.current = how === "key";
    setEditing(false);
  };

  const said = problem ? (
    <p id={problemId} className="px-1.5 text-sm text-destructive">
      {problem}
    </p>
  ) : null;
  if (!editing) {
    return (
      // The name stands flush with the text of the row, its hover surface reaching a little
      // beyond it: the negative margin sits on this outer box. On the button inside, Chrome
      // left it out of the width of the boxes around it but not of the room it gave the name,
      // and even "Fruit" came out cut (V60).
      <span className="-mx-1.5 flex max-w-[calc(100%+0.75rem)] min-w-0 flex-col items-start">
        <span className="flex max-w-full min-w-0 items-center gap-2">
          <button
            ref={button}
            type="button"
            aria-label={label}
            aria-describedby={problem ? problemId : undefined}
            className={cn(
              "relative inline-flex max-w-full min-w-0 cursor-text items-center gap-1 rounded-md px-1.5 text-left font-medium transition-colors duration-(--dur-state) before:absolute before:inset-x-0 before:top-1/2 before:h-11 before:-translate-y-1/2 hover:bg-well",
              className,
            )}
            onClick={() => {
              done.current = false;
              setName(value);
              setEditing(true);
            }}
          >
            {/* Cut with "…" only when it does not fit; the whole name on hovering it (V60). */}
            <span data-inline-name className="min-w-0 truncate" title={value}>
              {value}
            </span>
            {after}
          </button>
          <SavedHint shown={saved.shown} />
        </span>
        {said}
      </span>
    );
  }
  return (
    <form
      className="min-w-0 flex-1"
      onSubmit={(event) => {
        event.preventDefault();
        end("key", true);
      }}
    >
      <Input
        ref={field}
        aria-label={fieldLabel}
        maxLength={maxLength}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
        onBlur={() => {
          end("left", true);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          // Escape gives the change up; the name is the stored one again.
          event.preventDefault();
          event.stopPropagation();
          end("key", false);
        }}
      />
    </form>
  );
}
