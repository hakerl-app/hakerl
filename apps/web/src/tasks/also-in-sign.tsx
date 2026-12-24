import type { TaskSummary } from "@hakerl/shared";
import { LayersIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

/**
 * The small sign of a task in further projects (A17) on a card or a row: a stack and how many
 * other projects it stands in, said in words for screen readers. Wherever the task is shown,
 * that is the number of `alsoIn`: the server leaves the project it is shown in out of it.
 */
export function AlsoInSign({ task, className }: { task: TaskSummary; className?: string }) {
  const { t } = useTranslation();
  const count = task.alsoIn?.length ?? 0;
  if (count === 0) return null;
  return (
    <span data-also-in className={cn("inline-flex items-center gap-1", className)}>
      <LayersIcon aria-hidden="true" className="size-3.5" />
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{t("tasks.alsoIn.count", { count })}</span>
    </span>
  );
}
