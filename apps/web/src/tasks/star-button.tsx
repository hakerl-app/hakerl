import { StarIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

interface StarButtonProps {
  title: string;
  starred: boolean;
  /** A change is on its way: the button waits, but keeps the keyboard focus. */
  disabled?: boolean;
  onToggle: (starred: boolean) => void;
}

/** The star "Wichtig" (A6): a toggle with a filled star and a spoken state, not colour alone. */
export function StarButton({ title, starred, disabled, onToggle }: StarButtonProps) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      aria-pressed={starred}
      aria-label={t(starred ? "tasks.star.unmarkLabel" : "tasks.star.markLabel", { title })}
      // The state in words for the mouse too, not only the filled star.
      title={t(starred ? "tasks.star.unmark" : "tasks.star.mark")}
      // Not switched off: a button that is switched off drops the keyboard focus.
      aria-disabled={disabled ? true : undefined}
      // The look of a button with a symbol alone (design guide, "Gestaltung 2"): no frame,
      // a tint under the pointer, the accent colour and a filled symbol when chosen.
      className={cn(
        "relative flex size-control shrink-0 items-center justify-center rounded-md transition-[background-color,color,transform] ease-soft",
        "before:absolute before:-inset-1 hover:bg-well active:scale-[0.92] aria-disabled:opacity-50",
        starred ? "text-primary" : "text-muted-foreground hover:text-foreground",
      )}
      onClick={() => {
        if (!disabled) onToggle(!starred);
      }}
    >
      <StarIcon aria-hidden="true" className="size-5" fill={starred ? "currentColor" : "none"} />
    </button>
  );
}
