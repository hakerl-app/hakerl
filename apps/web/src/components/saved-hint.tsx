import { CheckIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

/**
 * Says "Gespeichert" for a moment after a field saved by itself. The element is always there,
 * so that screen readers hear the words when they appear.
 */
export function SavedHint({ shown, className }: { shown: boolean; className?: string }) {
  const { t } = useTranslation();
  return (
    <span
      role="status"
      className={cn(
        "inline-flex items-center gap-1 text-sm font-medium text-muted-foreground",
        className,
      )}
    >
      {shown ? (
        <>
          <CheckIcon aria-hidden="true" className="size-4" />
          {t("common.savedShort")}
        </>
      ) : null}
    </span>
  );
}
