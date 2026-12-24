import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  NO_STREAK,
  STREAK_GAP,
  type Streak,
  StreakContext,
  streakAfterDone,
  streakAfterUndo,
  streakAt,
} from "./streak";

/**
 * Holds the streak of the open window (J6); it ends five minutes after the last done task.
 * A screen reader hears each step from the second on. The words stand apart from the
 * header: a region that is read aloud stays open while a dialog hides the page, and inside
 * the header it would split the page into many hidden pieces.
 */
export function StreakProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [streak, setStreak] = useState<Streak>(NO_STREAK);
  // The same streak for the steps that run before the next render.
  const latest = useRef<Streak>(NO_STREAK);
  useEffect(() => {
    if (streak.count === 0) return;
    const timer = window.setTimeout(
      () => {
        latest.current = streakAt(latest.current, Date.now());
        setStreak(latest.current);
      },
      streak.last + STREAK_GAP - Date.now() + 50,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [streak]);
  const value = useMemo(
    () => ({
      count: streak.count,
      done: () => {
        const now = Date.now();
        latest.current = streakAfterDone(streakAt(latest.current, now), now);
        setStreak(latest.current);
        return latest.current.count;
      },
      undone: () => {
        latest.current = streakAfterUndo(latest.current);
        setStreak(latest.current);
      },
    }),
    [streak.count],
  );
  return (
    <StreakContext value={value}>
      {children}
      <span aria-live="polite" className="sr-only">
        {streak.count >= 2 ? t("effects.streak", { count: streak.count }) : ""}
      </span>
    </StreakContext>
  );
}
