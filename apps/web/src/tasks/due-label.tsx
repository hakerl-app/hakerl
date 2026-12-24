import type { DueFields } from "@hakerl/shared";
import { useTranslation } from "react-i18next";

import { useUser } from "@/auth/user-context";
import { cn } from "@/lib/utils";

import { describeDue } from "./due";

/**
 * Due date of a task for cards and lists. "Heute" is tinted, overdue is in the danger colour and
 * says so in words (colour is never the only signal), done and later dates are quiet.
 */
export function DueLabel({ task, className }: { task: DueFields; className?: string }) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const due = describeDue(task, new Date(), user.timezone, i18n.language, t);
  if (!due) return null;
  return (
    <span
      data-due={due.state}
      className={cn(
        "whitespace-nowrap",
        due.state === "today" && "font-semibold text-secondary-foreground",
        due.state === "overdue" && "font-semibold text-destructive",
        (due.state === "upcoming" || due.state === "done") && "text-muted-foreground",
        className,
      )}
    >
      {due.text}
    </span>
  );
}
