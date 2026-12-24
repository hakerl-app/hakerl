import type { LabelInfo } from "@hakerl/shared";

import { cn } from "@/lib/utils";

/**
 * Label chip (design guide "Chip", V29): a neutral, fully rounded area in the colour of the
 * well, with a dot in the colour of the label and its name. The colour is never the only
 * sign: the name says which label it is. The classes bg-label-<colour>-foreground are
 * generated from design/tokens.json; an unknown colour gets a quiet dot.
 */
export function LabelChip({
  label,
  className,
}: {
  label: Pick<LabelInfo, "name" | "color">;
  className?: string;
}) {
  return (
    <span
      data-label-chip
      className={cn(
        "inline-flex h-5.5 max-w-full items-center gap-1.5 rounded-full bg-well pr-2.25 pl-2 text-xs font-medium text-foreground",
        className,
      )}
    >
      <span
        aria-hidden="true"
        data-label-dot
        className={cn(
          "size-1.75 shrink-0 rounded-full bg-muted-foreground",
          `bg-label-${label.color}-foreground`,
        )}
      />
      <span className="truncate" title={label.name}>
        {label.name}
      </span>
    </span>
  );
}
