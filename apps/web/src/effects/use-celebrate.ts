import type { TaskPriority } from "@hakerl/shared";
import { useCallback } from "react";

import { burst } from "./confetti";
import { useStreak } from "./streak";
import { useEffects } from "./use-effects";
import { useSound } from "./use-sound";

/**
 * What follows a task that was done (J6): the chord, or the chord of the streak one tone
 * higher per step; confetti from the check; one more in the streak. The task is done already:
 * nothing here holds an action up. Without "Bewegung und Effekte" there is neither confetti
 * nor a streak; the sound follows its own switch.
 *
 * @returns the function to call with the check (or the card) and the priority of the task
 */
export function useCelebrate(): (from: Element | DOMRect | null, priority: TaskPriority) => void {
  const { motion } = useEffects();
  const play = useSound();
  const streak = useStreak();
  return useCallback(
    (from: Element | DOMRect | null, priority: TaskPriority) => {
      const count = motion ? streak.done() : 0;
      if (count >= 2) play("streak", count);
      else play("done");
      if (!motion) return;
      // An element that is gone meanwhile has no place any more: then from the middle.
      const box =
        from instanceof Element
          ? from.isConnected
            ? from.getBoundingClientRect()
            : undefined
          : (from ?? undefined);
      const point = box
        ? { x: box.left + box.width / 2, y: box.top + box.height / 2 }
        : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
      // Confetti is decoration: if it cannot load, nothing else is affected.
      burst(point, priority).catch(() => undefined);
    },
    [motion, play, streak],
  );
}
