import { CloudUploadIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

import { useUnsent } from "./use-offline";

/** "Noch nicht gesendet" at a task with something in the outbox (H2). */
export function UnsentLabel({ taskId, className }: { taskId: string; className?: string }) {
  const { t } = useTranslation();
  if (!useUnsent(taskId)) return null;
  return (
    <span
      data-unsent
      className={cn(
        "inline-flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground",
        className,
      )}
    >
      <CloudUploadIcon aria-hidden="true" className="size-3.5 shrink-0" />
      {t("offline.unsent")}
    </span>
  );
}
