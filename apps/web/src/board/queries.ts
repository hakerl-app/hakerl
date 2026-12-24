import type {
  BoardInfo,
  ColumnInfo,
  TaskDetails,
  TaskPriority,
  UpdateColumnRequest,
} from "@hakerl/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "@/api/client";
import { placeBefore, VIEWS_KEY } from "@/tasks/queries";
import { useStreak } from "@/effects/streak";
import { useCelebrate } from "@/effects/use-celebrate";
import { useOfferMoveUndo } from "@/tasks/use-move-undo";

import { type Lanes, withLanes } from "./lanes";

const boardKey = (projectId: string) => ["board", projectId] as const;

interface CardMove {
  taskId: string;
  columnId: string;
  position: number;
  /** The board as it was shown before this move, to go back to if the server refuses. */
  before: BoardInfo | undefined;
}

/**
 * Moves a card (C1, G2). The board shows the new order at once; the server stores it, and its
 * answer replaces what was shown.
 *
 * Several moves can be on their way at once (two cards dropped shortly after each other).
 * They go to the server one after the other, in the order of the drops. Every refused move
 * is reported, also when another move followed it. The board is asked again only after the
 * last move on its way: an answer in between would show an older order than the screen.
 *
 * @param refresh asks the server for the board again
 */
export function useMoveCard(projectId: string, refresh: () => void) {
  const queryClient = useQueryClient();
  const offerMoveUndo = useOfferMoveUndo();
  const celebrate = useCelebrate();
  const streak = useStreak();
  // Kept here, not read from the mutation: that only knows about the latest call.
  const [failure, setFailure] = useState<{ error: unknown; taskId: string } | null>(null);
  const mutationKey = ["board-move", projectId] as const;
  const alone = () => queryClient.isMutating({ mutationKey }) === 1;
  const mutation = useMutation({
    mutationKey,
    scope: { id: `board-move:${projectId}` },
    mutationFn: (move: CardMove) =>
      api<TaskDetails>(`/tasks/${move.taskId}`, {
        method: "PATCH",
        body: { columnId: move.columnId, position: move.position },
      }),
    onSuccess: (task) => {
      // A card that goes into the done column or out of it is checked off or opened again
      // (C11): the views and their counters count open tasks, and a task view may hold it.
      queryClient.setQueryData(["task", task.id], task);
      void queryClient.invalidateQueries({ queryKey: VIEWS_KEY });
    },
    onError: (error, move) => {
      setFailure({ error, taskId: move.taskId });
      // With nothing else on its way the cards go back at once. Otherwise later moves are
      // already shown on top of this one; the answer of the server after the last of them
      // puts everything right.
      if (alone() && move.before) queryClient.setQueryData(boardKey(projectId), move.before);
    },
    onSettled: () => {
      if (alone()) refresh();
    },
  });
  return {
    /** The failure of the last move that was refused, until the next move starts. */
    error: failure?.error ?? null,
    /** The task of that move: its handle gets the keyboard focus back. */
    failedTaskId: failure?.taskId ?? null,
    /** @param lanes the order of the whole board after the move */
    move(taskId: string, columnId: string, position: number, lanes: Lanes) {
      const before = queryClient.getQueryData<BoardInfo>(boardKey(projectId));
      if (before) queryClient.setQueryData(boardKey(projectId), withLanes(before, lanes));
      setFailure(null);
      const card = before?.tasks.find((task) => task.id === taskId);
      const place = card ? placeBefore(card, before) : null;
      // The answer is waited for by the request itself: the card that moved is a new one in
      // its new column. A refusal is said at the board (onError).
      mutation.mutateAsync({ taskId, columnId, position, before }).then(
        (moved) => {
          // Into the done column: done, with its effect (C11, J6). "Rückgängig" takes the
          // step of the streak back with it.
          const finished = card !== undefined && !card.done && moved.done;
          if (card && place) {
            offerMoveUndo(card.title, place, moved, finished ? streak.undone : undefined);
          }
          if (finished) {
            celebrate(document.querySelector(`[data-task-row="${taskId}"]`), card.priority);
          }
        },
        () => undefined,
      );
    },
  };
}

/**
 * A new card at the end of a column. Cards entered quickly one after the other are sent in
 * that order (scope), and none waits for the board to be loaded again: the board catches up
 * in the background.
 */
export function useAddCard(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    scope: { id: `board-add:${projectId}` },
    mutationFn: (card: {
      title: string;
      columnId: string;
      due?: { date: string; time: string | null };
      priority?: TaskPriority;
      assigneeIds?: string[];
      /** The whole pasted line, where its title had to be cut (B8). */
      description?: string;
    }) => api<TaskDetails>(`/projects/${projectId}/tasks`, { method: "POST", body: card }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: VIEWS_KEY });
      void queryClient.invalidateQueries({ queryKey: boardKey(projectId) });
    },
  });
}

/** Columns: add, rename, move, delete. Every answer is the list of columns in their order. */
export function useColumnMutations(projectId: string) {
  const queryClient = useQueryClient();
  const onSuccess = (columns: ColumnInfo[]) => {
    queryClient.setQueryData<BoardInfo>(boardKey(projectId), (board) =>
      board ? { ...board, columns } : board,
    );
  };
  // Deleting a column moves its tasks, and a refused change often means that somebody else
  // changed the columns meanwhile: either way the board is asked again, in the background.
  const onSettled = () => {
    void queryClient.invalidateQueries({ queryKey: boardKey(projectId) });
  };
  // Changes to the columns of one board are sent one after the other, in their order.
  const scope = { id: `board-columns:${projectId}` };
  return {
    add: useMutation({
      scope,
      mutationFn: (name: string) =>
        api<ColumnInfo[]>(`/projects/${projectId}/columns`, { method: "POST", body: { name } }),
      onSuccess,
      onSettled,
    }),
    update: useMutation({
      scope,
      mutationFn: ({ id, changes }: { id: string; changes: UpdateColumnRequest }) =>
        api<ColumnInfo[]>(`/columns/${id}`, { method: "PATCH", body: changes }),
      onSuccess,
      onSettled,
    }),
    remove: useMutation({
      scope,
      mutationFn: ({ id, moveTo }: { id: string; moveTo: string | null }) =>
        api<ColumnInfo[]>(`/columns/${id}${moveTo ? `?moveTo=${moveTo}` : ""}`, {
          method: "DELETE",
        }),
      onSuccess,
      onSettled,
    }),
  };
}
