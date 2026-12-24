import type { BoardInfo, ProjectInfo, TaskDetails } from "@hakerl/shared";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { useOfferUndo } from "@/layout/undo-context";
import { INBOX_KEY, PROJECTS_KEY } from "@/projects/queries";

import { moveBack, type PlaceBefore } from "./queries";

/**
 * Whether the way back can put things as they were. Not after a move into a project of
 * another owner by somebody who does not own it: only that owner may move it out again. And
 * not for a done card put into the done column from another column: the way out of the done
 * column opens a card (C11), but this one was done before.
 */
function canGoBack(queryClient: QueryClient, before: PlaceBefore, moved: TaskDetails): boolean {
  if (moved.projectId !== before.projectId) {
    if (moved.role === "OWNER") return true;
    const known = [
      ...(queryClient.getQueryData<ProjectInfo[]>(PROJECTS_KEY) ?? []),
      ...[queryClient.getQueryData<ProjectInfo>(INBOX_KEY)].filter((entry) => entry !== undefined),
    ];
    const owner = (id: string) => known.find((project) => project.id === id)?.owner.id;
    const there = owner(moved.projectId);
    return there !== undefined && there === owner(before.projectId);
  }
  if (!before.done || moved.columnId === before.columnId) return true;
  const board = queryClient.getQueryData<BoardInfo>(["board", moved.projectId]);
  return !board?.columns.some((column) => column.id === moved.columnId && column.done);
}

/**
 * Offers the way back after a task was moved (V52): to another place in its column, to
 * another column, or to another project or list.
 */
export function useOfferMoveUndo() {
  const { t } = useTranslation();
  const offerUndo = useOfferUndo();
  const queryClient = useQueryClient();
  /** @param undone what else goes back with it, e.g. one step of the streak (J6) */
  return (title: string, before: PlaceBefore, moved: TaskDetails, undone?: () => void) => {
    if (!canGoBack(queryClient, before, moved)) return;
    offerUndo({
      text: t("tasks.moved", { title }),
      undo: async () => {
        const back = await moveBack(queryClient, moved, before);
        undone?.();
        return back;
      },
    });
  };
}
