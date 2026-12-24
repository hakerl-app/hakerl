import { createContext, use } from "react";

/** Done tasks at most this far apart make a streak (J6). */
export const STREAK_GAP = 5 * 60 * 1000;

export interface Streak {
  /** Done tasks in a row, each within five minutes of the one before. */
  readonly count: number;
  /** When the last one was done, in ms of the clock. */
  readonly last: number;
}

export const NO_STREAK: Streak = { count: 0, last: 0 };

/** One more task done at `now`: the streak goes on, or starts anew after a longer pause. */
export function streakAfterDone(streak: Streak, now: number): Streak {
  const goesOn = streak.count > 0 && now - streak.last <= STREAK_GAP;
  return { count: goesOn ? streak.count + 1 : 1, last: now };
}

/** "Rückgängig" takes the last one back. */
export function streakAfterUndo(streak: Streak): Streak {
  return streak.count <= 1 ? NO_STREAK : { count: streak.count - 1, last: streak.last };
}

/** What stands at `now`: after five minutes without a done task the streak is over. */
export function streakAt(streak: Streak, now: number): Streak {
  return streak.count > 0 && now - streak.last > STREAK_GAP ? NO_STREAK : streak;
}

/** The streak of the open window (J6): it is not stored and not sent anywhere. */
export const StreakContext = createContext<{
  count: number;
  /** A task was done: gives the count of the streak with it. */
  done: () => number;
  undone: () => void;
}>({ count: 0, done: () => 0, undone: () => undefined });

export function useStreak() {
  return use(StreakContext);
}
