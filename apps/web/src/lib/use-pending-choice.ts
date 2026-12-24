import { useState } from "react";

/**
 * A choice that is shown at once while it is on its way to the server: the control shows what
 * was chosen and stays usable, and a second choice builds on the first. Once the last change
 * is settled the stored value is shown again, which then is the chosen one, or after a
 * failure the old one.
 *
 * @param stored the value as the server has it
 * @returns `value` to show, and `choose(next)`, which gives the function to call when the
 *   change is settled
 */
export function usePendingChoice<T>(stored: T): {
  value: T;
  choose: (next: T) => () => void;
} {
  const [chosen, setChosen] = useState<{ value: T } | null>(null);
  return {
    value: chosen ? chosen.value : stored,
    choose: (next) => {
      const mine = { value: next };
      setChosen(mine);
      // Only the last choice clears itself: an earlier one has been replaced by then.
      return () => {
        setChosen((current) => (current === mine ? null : current));
      };
    },
  };
}
