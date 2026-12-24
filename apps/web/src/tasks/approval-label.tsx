import type { ApprovalSign, TaskSummary } from "@hakerl/shared";
import { type LucideIcon, StampIcon, ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

const ICONS: Readonly<Record<ApprovalSign, LucideIcon>> = {
  PENDING: StampIcon,
  GRANTED: ThumbsUpIcon,
  REFUSED: ThumbsDownIcon,
};

/**
 * How the newest approval of a task stands (D13), for cards and lists: a sign and the word. An
 * open or a refused one is stronger. On a done task it no longer matters.
 */
export function ApprovalLabel({ task, className }: { task: TaskSummary; className?: string }) {
  const { t } = useTranslation();
  if (!task.approval || task.done) return null;
  const Icon = ICONS[task.approval];
  return (
    <span
      data-approval={task.approval}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap",
        task.approval === "REFUSED" && "font-semibold text-destructive",
        task.approval === "PENDING" && "font-semibold text-secondary-foreground",
        task.approval === "GRANTED" && "text-muted-foreground",
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {t(`approvals.sign.${task.approval}`)}
    </span>
  );
}
