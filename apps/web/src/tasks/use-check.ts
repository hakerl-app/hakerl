import type { TaskSummary } from "@hakerl/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useNotify } from "@/layout/shell-context";
import { useStreak } from "@/effects/streak";
import { useCelebrate } from "@/effects/use-celebrate";
import { useOfferUndo, useTakeUndo } from "@/layout/undo-context";

import { undoDone, type useUpdateTask } from "./queries";

/**
 * The round check of a task (U2): ticks it off or opens it again. A tick offers the way back
 * in the notice (V52): the task is open again at the place it had before, and a repeating
 * task takes the next one of its series back. Opening a task again offers nothing: one more
 * click on the check undoes it.
 *
 * @param update the mutation of the view, whose error says what went wrong
 */
export function useCheck(update: ReturnType<typeof useUpdateTask>) {
  const { t } = useTranslation();
  const offerUndo = useOfferUndo();
  const takeUndo = useTakeUndo();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const celebrate = useCelebrate();
  const streak = useStreak();
  /**
   * @param after what the caller wants to know: that the tick failed (the caller shows why,
   *   e.g. when the view with the error is gone), or that it was taken back with "Rückgängig"
   */
  return (
    task: TaskSummary,
    checked: boolean,
    after: { failed?: (error: unknown) => void; undone?: () => void } = {},
  ) => {
    // While a change is on its way the check only waits.
    if (update.isPending) return;
    // Unticked while the notice of the tick still stands: that is its way back, which also
    // takes the next task of a series back. A plain "open again" would leave it standing.
    const standing = checked ? null : takeUndo(`done:${task.id}`);
    // Where the check that was ticked stands now: the confetti flies from there (J6), also
    // when the check is gone by the time the answer comes.
    const check = document.activeElement?.getBoundingClientRect() ?? null;
    if (standing) {
      standing.undo().catch((error: unknown) => {
        notify(t("notices.undoFailed", { reason: errorMessage(t, error) }));
      });
      return;
    }
    // Where the card stands now, before the tick sends it to the done column.
    const before = { columnId: task.columnId, position: task.position };
    // Kept by the request itself, not by the view: a card that is ticked off moves to
    // another column, and the view it was ticked in may be gone when the answer comes.
    update.mutateAsync({ id: task.id, changes: { done: checked } }).then(
      () => {
        if (!checked) return;
        celebrate(check, task.priority);
        offerUndo({
          key: `done:${task.id}`,
          text: t("tasks.checkedOff", { title: task.title }),
          undo: async () => {
            const reopened = await undoDone(queryClient, task.id, before);
            // "Rückgängig" counts one back (J6).
            streak.undone();
            after.undone?.();
            return reopened;
          },
        });
      },
      // The reason stands where the view shows the error of its mutation.
      (error: unknown) => {
        after.failed?.(error);
      },
    );
  };
}
