import type { BoardInfo } from "@hakerl/shared";
import { createContext, use } from "react";

// "Wartet auf n" (A14): how many open predecessors a task has on the board of its project.
// The cards and rows of a project read it from here; elsewhere nothing is shown.

export const WaitingCounts = createContext<ReadonlyMap<string, number>>(new Map());

/** Counts, per task of the board, the predecessors on the same board that are still open. */
export function waitingOf(board: Pick<BoardInfo, "tasks" | "dependencies"> | undefined) {
  const open = new Set((board?.tasks ?? []).filter((task) => !task.done).map((task) => task.id));
  const counts = new Map<string, number>();
  for (const { fromId, toId } of board?.dependencies ?? []) {
    if (open.has(fromId)) counts.set(toId, (counts.get(toId) ?? 0) + 1);
  }
  return counts;
}

/** How many open predecessors this task has on its board; 0 outside a project. */
export function useWaitingFor(taskId: string): number {
  return use(WaitingCounts).get(taskId) ?? 0;
}
