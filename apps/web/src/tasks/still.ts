import type { TaskSummary } from "@hakerl/shared";

import type { useUpdateTask } from "./queries";

/** What decides how a card or row looks; with a thousand of them, drawing all takes seconds. */
export interface StillProps {
  task: TaskSummary;
  update: ReturnType<typeof useUpdateTask>;
  /** The minute it is: due dates change their words and colour with the clock. */
  minute: number;
}

export const minuteNow = () => Math.floor(Date.now() / 60_000);

/**
 * Whether a card or row may stay as it is drawn. A list draws its rows for every step of the
 * address and of a drag; their content is drawn again only when something changed in it.
 */
export function staysSame(before: StillProps, after: StillProps): boolean {
  return (
    before.task === after.task &&
    before.minute === after.minute &&
    // The mutation is a new object on every render; these say whether it did anything.
    before.update.mutate === after.update.mutate &&
    before.update.status === after.update.status &&
    before.update.variables === after.update.variables
  );
}
