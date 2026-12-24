import type { BoardInfo } from "@hakerl/shared";
import { HourglassIcon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { useTranslation } from "react-i18next";

import { WaitingCounts, waitingOf } from "./waiting-count";

/** Gives the cards and rows of a project the open predecessors of their tasks (A14). */
export function WaitingProvider({
  board,
  children,
}: {
  board: Pick<BoardInfo, "tasks" | "dependencies"> | undefined;
  children: ReactNode;
}) {
  const counts = useMemo(() => waitingOf(board), [board]);
  return <WaitingCounts value={counts}>{children}</WaitingCounts>;
}

/** The quiet hint on a card or a row: an hourglass and "Wartet auf 2". */
export function WaitingHint({ count }: { count: number }) {
  const { t } = useTranslation();
  if (count === 0) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
      <HourglassIcon aria-hidden="true" className="size-3.5" />
      {t("tasks.relations.waiting", { count })}
    </span>
  );
}
