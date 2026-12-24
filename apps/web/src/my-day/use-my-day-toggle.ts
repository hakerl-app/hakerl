import type { TaskDetails } from "@hakerl/shared";

import { useMyDay, useMyDayMutations } from "./queries";
import { useTakeOffMyDay } from "./use-take-off";

/**
 * Putting a task on today's "Mein Tag" or taking it off (B1). The list is personal, so readers
 * can plan a task too. Archived tasks and tasks of an archived project are not planned.
 */
export function useMyDayToggle(
  task: Pick<TaskDetails, "id" | "title" | "archivedAt"> & { projectArchived?: boolean },
) {
  const myDay = useMyDay();
  const { add, remove } = useMyDayMutations();
  const takeOff = useTakeOffMyDay();
  const stored = myDay.data?.tasks.some((entry) => entry.id === task.id) ?? false;
  // The button answers at once (V50): what was asked for shows while it is on its way.
  const planned =
    add.isPending && add.variables === task.id
      ? true
      : remove.isPending && remove.variables === task.id
        ? false
        : stored;
  return {
    /** False while the list is unknown or the task cannot be planned: no button then. */
    available: !task.archivedAt && !task.projectArchived && myDay.data !== undefined,
    planned,
    pending: add.isPending || remove.isPending,
    failure: add.error ?? remove.error,
    toggle: () => {
      // Taken off, the notice offers the way back (V52).
      if (planned) takeOff(remove, task);
      else add.mutate(task.id);
    },
  };
}
