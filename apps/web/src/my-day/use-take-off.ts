import type { MyDayInfo } from "@hakerl/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { useOfferUndo } from "@/layout/undo-context";

import { MY_DAY_KEY, putBackOnMyDay, type useMyDayMutations } from "./queries";

type Remove = ReturnType<typeof useMyDayMutations>["remove"];

/**
 * "Aus Mein Tag entfernen" (B1): the task goes off today's list at once, and the notice offers
 * the way back to its place on the list (V52).
 */
export function useTakeOffMyDay() {
  const { t } = useTranslation();
  const offerUndo = useOfferUndo();
  const queryClient = useQueryClient();
  return (remove: Remove, task: { id: string; title: string }) => {
    // The order before: the task comes back to where it stood.
    const order =
      queryClient.getQueryData<MyDayInfo>(MY_DAY_KEY)?.tasks.map((entry) => entry.id) ?? [];
    // Waited for by the request itself: the row is gone with the answer.
    remove.mutateAsync(task.id).then(
      () => {
        offerUndo({
          text: t("myDay.removed", { title: task.title }),
          undo: () => putBackOnMyDay(queryClient, task.id, order),
        });
      },
      // The reason stands where the error of the mutation is shown.
      () => undefined,
    );
  };
}
