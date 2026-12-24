import { type DeadlineFields, deadlineState } from "@hakerl/shared";
import { HourglassIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useToday } from "@/lib/use-today";
import { cn } from "@/lib/utils";

import { describeDeadline } from "./deadline-text";

/**
 * The hard deadline of a task for cards and lists, with a sign of its own beside the due date.
 * Missed is in the danger colour and says so in words; today and tomorrow are stronger.
 */
export function DeadlineLabel({ task, className }: { task: DeadlineFields; className?: string }) {
  const { t, i18n } = useTranslation();
  const today = useToday();
  const text = describeDeadline(task, today, i18n.language, t);
  if (text === null) return null;
  const state = deadlineState(task, today);
  return (
    <span
      data-deadline={state}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap",
        state === "missed" && "font-semibold text-destructive",
        (state === "today" || state === "tomorrow") && "font-semibold text-secondary-foreground",
        state === "upcoming" && "text-muted-foreground",
        className,
      )}
    >
      <HourglassIcon aria-hidden="true" className="size-3.5 shrink-0" />
      {text}
    </span>
  );
}
