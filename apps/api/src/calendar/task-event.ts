import type { Language } from "@hakerl/shared";

import type { IcsEvent } from "./ics.js";

/** What the feed needs of a task. */
export interface FeedTask {
  readonly id: string;
  readonly title: string;
  readonly milestone: boolean;
  /** The calendar day of the due date (a date column: midnight UTC). */
  readonly dueDate: Date | null;
  /** The instant, when the due date has a time of day. */
  readonly dueAt: Date | null;
  readonly startDate: Date | null;
  /** The hard deadline (A20). */
  readonly deadline: Date | null;
  readonly updatedAt: Date;
}

/** A timed task is an event of this length. */
export const TIMED_EVENT_MS = 30 * 60 * 1000;
/** Marks a milestone (C14) in the title, as on the board. */
export const MILESTONE_MARK = "◆";
/** Says that the day is a hard deadline (A20), not a due date. */
export const DEADLINE_WORDS: Readonly<Record<Language, string>> = {
  de: "(harter Termin)",
  en: "(hard deadline)",
};

const dayOf = (date: Date) => date.toISOString().slice(0, 10);

/** "2026-12-31" → "2027-01-01" */
export function nextDay(day: string): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10);
}

/**
 * The event of a task in the calendar feed (F4); without a due date its hard deadline (A20)
 * as a whole day, or null without either. With a due date:
 * - with a start date: whole days from the start to the due day;
 * - with a time of day: 30 minutes from then;
 * - else the due day as a whole day.
 * Only the title, a mark for a milestone, and the link to the task; never the description.
 */
export function taskEvent(
  task: FeedTask,
  appUrl: string | null,
  language: Language,
): IcsEvent | null {
  const last = task.dueDate ?? task.deadline;
  if (last === null) return null;
  const due = dayOf(last);
  const base = {
    uid: `${task.id}@hakerl`,
    stamp: task.updatedAt,
    summary: [
      ...(task.milestone ? [MILESTONE_MARK] : []),
      task.title,
      ...(task.dueDate === null ? [DEADLINE_WORDS[language]] : []),
    ].join(" "),
    url: appUrl === null ? undefined : `${appUrl.replace(/\/+$/, "")}/tasks/${task.id}`,
  };
  if (task.startDate !== null && !task.milestone && dayOf(task.startDate) <= due) {
    return { ...base, start: { day: dayOf(task.startDate) }, end: { day: nextDay(due) } };
  }
  if (task.dueAt !== null) {
    return {
      ...base,
      start: { at: task.dueAt },
      end: { at: new Date(task.dueAt.getTime() + TIMED_EVENT_MS) },
    };
  }
  return { ...base, start: { day: due }, end: { day: nextDay(due) } };
}
