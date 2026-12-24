import { type QueryKey, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { TAB_ID } from "@/api/client";
import { ME_QUERY_KEY } from "@/auth/auth";
import { isDragging, isDraggingAny, onDragEnded } from "@/board/drag-registry";

import { LiveClient } from "./live-client";
import { boardsOf, keysFor } from "./live-keys";

/** Events of this long are loaded together: one change often sends several. */
export const LIVE_BATCH_MS = 200;
/** How often a board that waits for a drag to end is looked at again. */
const RETRY_MS = 500;

/**
 * Real time (D6), once in the app shell: the live connection, and for each event the data
 * that it concerns is loaded again. What this tab did itself is skipped (it shows it already).
 * A board waits while a card of it is in the hand or a move of it is on its way: new data
 * under the hand would let the cards jump. After a break of the connection everything is
 * loaded again, since nothing that happened meanwhile is sent afterwards.
 */
export function useLiveUpdates(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const pending = new Map<string, QueryKey>();
    let timer: number | null = null;

    const moving = (board: string) =>
      queryClient.isMutating({
        mutationKey: board === "*" ? ["board-move"] : ["board-move", board],
      }) > 0;
    const blocked = (key: QueryKey) =>
      boardsOf(key).some((board) =>
        board === "*" ? isDraggingAny() || moving(board) : isDragging(board) || moving(board),
      );
    const flush = () => {
      timer = null;
      let waiting = false;
      for (const [id, key] of pending) {
        if (blocked(key)) {
          waiting = true;
          continue;
        }
        pending.delete(id);
        void queryClient.invalidateQueries({ queryKey: key });
      }
      if (waiting) schedule(RETRY_MS);
    };
    const schedule = (ms: number) => {
      timer ??= window.setTimeout(flush, ms);
    };

    const client = new LiveClient({
      onEvent: (event) => {
        if ("origin" in event && event.origin === TAB_ID) return;
        for (const key of keysFor(event)) pending.set(JSON.stringify(key), key);
        if (pending.size > 0) schedule(LIVE_BATCH_MS);
      },
      onOpen: (again) => {
        if (again) void queryClient.invalidateQueries();
      },
      onSignedOut: () => {
        void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      },
    });
    client.start();
    const stopListening = onDragEnded(() => {
      if (pending.size > 0) schedule(LIVE_BATCH_MS);
    });
    return () => {
      client.stop();
      stopListening();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [queryClient]);
}
