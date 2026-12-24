import { DiamondIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

/**
 * The sign of a milestone (C14, design guide "Raute"): a small filled diamond in the colour
 * of the accent before the title, and the word for screen readers. Never the form alone: the
 * word says it, and the task view names it in a row.
 */
export function MilestoneMark({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <>
      <DiamondIcon
        aria-hidden="true"
        className={cn(
          "mr-0.5 inline size-3.5 shrink-0 -translate-y-px fill-current text-primary",
          className,
        )}
      />
      <span className="sr-only">{t("tasks.milestone.spoken")}</span>{" "}
    </>
  );
}
