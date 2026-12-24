import {
  addDays,
  type BoardInfo,
  daysBetween,
  type DueInput,
  dueDay,
  planDay,
  type TaskDetails,
  type TaskSummary,
  zonedTimeToInstant,
} from "@hakerl/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { useOfferUndo } from "@/layout/undo-context";
import { afterTaskUpdate } from "@/tasks/queries";

import { timeOf } from "./calendar-grid";

// Moving a task in the calendar (C7): a drop on a day sets the due date to that day and keeps
// the time, on the clocks of the person who drags; a drop on "Ohne Fälligkeit" takes the due
// date away, except from a repeating task.

/** Where a task can be dropped: a day ("YYYY-MM-DD") or the group without due date. */
export type CalendarTarget = { readonly day: string } | { readonly undated: true };

/** The id of a drop target, and back. */
export const targetId = (target: CalendarTarget) =>
  "day" in target ? `day:${target.day}` : "undated";
export function targetOf(id: string): CalendarTarget | null {
  if (id === "undated") return { undated: true };
  const day = /^day:(\d{4}-\d{2}-\d{2})$/.exec(id)?.[1];
  return day ? { day } : null;
}

/**
 * The due date after a drop, or undefined when nothing changes (the same day, or a task
 * without due date dropped where it was).
 */
export function dueAfterDrop(
  task: TaskSummary,
  target: CalendarTarget,
  timeZone: string,
): DueInput | null | undefined {
  const day = dueDay(task, timeZone);
  if (!("day" in target)) return day === null ? undefined : null;
  // Without a due date the task stands on the day of its hard deadline (A20).
  if (planDay(task, timeZone) === target.day) return undefined;
  return { date: target.day, time: timeOf(task, timeZone) };
}

/**
 * Whether a drop is refused before it is sent: a repeating task keeps its due date, because
 * without one its repetition would end (A5). It is moved to another day, or its repetition is
 * ended in the task first.
 */
export const refusesDrop = (task: TaskSummary, due: DueInput | null) =>
  due === null && task.recurring;

/**
 * The start after a drop (A3): it moves by as many days as the due date, so that the task
 * keeps its length, and never past the new due date. A task without a due date before keeps
 * its start unless it lies after the new day. Under "Ohne Fälligkeit" the start stays.
 * Undefined when it does not change.
 */
export function startAfterDrop(
  task: TaskSummary,
  due: DueInput | null,
  timeZone: string,
): string | undefined {
  const start = task.startDate ?? null;
  if (start === null || due === null) return undefined;
  const day = dueDay(task, timeZone);
  const moved = day === null ? start : addDays(start, daysBetween(day, due.date));
  const kept = moved > due.date ? due.date : moved;
  return kept === start ? undefined : kept;
}

/** The task as the calendar shows it after the drop, before the server answers. */
export function withDue(
  task: TaskSummary,
  due: DueInput | null,
  timeZone: string,
  start?: string,
): TaskSummary {
  if (due === null) return { ...task, dueDate: null, dueAt: null };
  return {
    ...task,
    ...(start === undefined ? {} : { startDate: start }),
    dueDate: due.date,
    dueAt: due.time ? zonedTimeToInstant(due.date, due.time, timeZone).toISOString() : null,
  };
}

/** A drop that is on its way: the task, where it was, and where it goes. */
interface DueMove {
  readonly task: TaskSummary;
  readonly due: DueInput | null;
  /** The start that moves along (A3); left out when it stays. */
  readonly start: string | undefined;
}

/**
 * Sets the due date of a task that was dropped in the calendar. The calendar shows the new
 * day at once; a refusal puts the task back and is said in words (`error`). After the answer
 * the notice offers "Rückgängig". Live updates wait while it is on its way, as for a card on
 * the board: it carries the same key.
 */
export function useMoveDue(projectId: string) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const offerUndo = useOfferUndo();
  const user = useUser();
  const key = ["board", projectId] as const;
  const mutation = useMutation({
    mutationKey: ["board-move", projectId],
    mutationFn: ({ task, due, start }: DueMove) =>
      api<TaskDetails>(`/tasks/${task.id}`, {
        method: "PATCH",
        body: { due, ...(start === undefined ? {} : { start }) },
      }),
    onSuccess: (task, { due, start }) =>
      afterTaskUpdate(queryClient, task, { due, ...(start === undefined ? {} : { start }) }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const replace = (task: TaskSummary) => {
    queryClient.setQueryData<BoardInfo>(key, (board) =>
      board
        ? { ...board, tasks: board.tasks.map((entry) => (entry.id === task.id ? task : entry)) }
        : board,
    );
  };
  // A drop refused before it was sent: the task it was about.
  const [refused, setRefused] = useState<TaskSummary | null>(null);
  /** Sends the new days, shows them at once, and offers the way back. */
  const apply = (task: TaskSummary, due: DueInput | null, start: string | undefined) => {
    setRefused(null);
    const day = dueDay(task, user.timezone);
    // Where it was, in the words of the request: the day and time on the same clocks.
    const before: DueInput | null =
      day === null ? null : { date: day, time: timeOf(task, user.timezone) };
    // The start goes back with "Rückgängig" too, in the same request.
    const back = {
      due: before,
      ...(start === undefined ? {} : { start: task.startDate ?? null }),
    };
    replace(withDue(task, due, user.timezone, start));
    mutation.mutateAsync({ task, due, start }).then(
      () => {
        offerUndo({
          text: t("tasks.moved", { title: task.title }),
          undo: async () => {
            const undone = await api<TaskDetails>(`/tasks/${task.id}`, {
              method: "PATCH",
              body: back,
            });
            await Promise.all([
              afterTaskUpdate(queryClient, undone, back),
              queryClient.invalidateQueries({ queryKey: key }),
            ]);
            return undone;
          },
        });
      },
      () => {
        replace(task);
      },
    );
  };
  return {
    /** What went wrong with the last drop, in words; null when nothing did. */
    message: refused
      ? t("board.calendar.keepsDue", { title: refused.title })
      : mutation.error
        ? errorMessage(t, mutation.error)
        : null,
    move(task: TaskSummary, target: CalendarTarget) {
      const due = dueAfterDrop(task, target, user.timezone);
      if (due === undefined) return;
      if (refusesDrop(task, due)) {
        setRefused(task);
        return;
      }
      apply(task, due, startAfterDrop(task, due, user.timezone));
    },
    /**
     * Sets the days of a task from the timeline (C12): the due date (its time stays) and, when
     * given, the start. The same way as a drop in the calendar: at once, back on a refusal,
     * then the notice with "Rückgängig".
     */
    setDays(task: TaskSummary, end: string, start?: string) {
      apply(task, { date: end, time: timeOf(task, user.timezone) }, start);
    },
  };
}
