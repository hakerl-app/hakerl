import {
  addDays,
  type ExternalEventsInfo,
  type MyDayInfo,
  type ScheduleTaskRequest,
  type TaskDetails,
  type TaskPriority,
  zonedTimeToInstant,
} from "@hakerl/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { api } from "@/api/client";
import { useUser } from "@/auth/user-context";
import { fetchInbox, INBOX_KEY } from "@/projects/queries";
import { EXTERNAL_CALENDARS_KEY } from "@/routes/settings/query-keys";
import { VIEWS_KEY } from "@/tasks/queries";

/**
 * Today's list. The key lies under the views: whatever changes a task refreshes it as well.
 */
export const MY_DAY_KEY = [...VIEWS_KEY, "my-day"] as const;

/** Never ask more often than this when the server still names the old day. */
const SHORTEST_WAIT_MS = 30_000;
/** Longest delay a timer takes. */
const LONGEST_WAIT_MS = 2 ** 31 - 1;

/**
 * "Mein Tag" (B1): the list of today and the suggestions. The list belongs to a calendar day;
 * when that day ends on the user's clocks, the page asks again and gets the new, empty list.
 */
export function useMyDay() {
  const user = useUser();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: MY_DAY_KEY, queryFn: () => api<MyDayInfo>("/my-day") });
  const day = query.data?.day;
  const fetchedAt = query.dataUpdatedAt;
  useEffect(() => {
    if (!day) return;
    const midnight = zonedTimeToInstant(addDays(day, 1), "00:00", user.timezone).getTime();
    const wait = Math.max(SHORTEST_WAIT_MS, midnight - Date.now() + 1_000);
    const timer = setTimeout(
      () => {
        // The counters and the views by day ("Heute", "Überfällig") turn over as well.
        void queryClient.invalidateQueries({ queryKey: VIEWS_KEY });
      },
      Math.min(wait, LONGEST_WAIT_MS),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [day, fetchedAt, user.timezone, queryClient]);
  return query;
}

/**
 * Takes over a day plan (K4, K5): the chosen tasks go to the top of today's list, in their
 * order. What is on the list already stays behind them.
 */
export function usePlanMyDay() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (taskIds: string[]) =>
      api<MyDayInfo>("/my-day/plan", { method: "PUT", body: { taskIds } }),
    onSuccess: (info) => {
      queryClient.setQueryData(MY_DAY_KEY, info);
      // The counter in the sidebar.
      return queryClient.invalidateQueries({ queryKey: [...VIEWS_KEY, "counts"] });
    },
  });
}

/**
 * Puts a task that was just taken off today's list back, at its place (V52).
 * @param order the ids of the list before it was taken off, first to last
 */
export async function putBackOnMyDay(
  queryClient: QueryClient,
  taskId: string,
  order: string[],
): Promise<MyDayInfo> {
  await api<MyDayInfo>("/my-day", { method: "POST", body: { taskId } });
  const info = await api<MyDayInfo>("/my-day/order", { method: "PUT", body: { taskIds: order } });
  queryClient.setQueryData(MY_DAY_KEY, info);
  await queryClient.invalidateQueries({ queryKey: [...VIEWS_KEY, "counts"] });
  return info;
}

/** The appointments of today from calendars of other programs (F8), for the schedule. */
export function useExternalEvents() {
  return useQuery({
    // Below the calendars: a calendar added or removed changes the appointments, too.
    queryKey: [...EXTERNAL_CALENDARS_KEY, "today"],
    queryFn: () => api<ExternalEventsInfo>("/external-calendars/today"),
    // The server itself asks the calendars at most every 15 minutes.
    refetchInterval: 15 * 60_000,
  });
}

/** Gives a task of today a time in the schedule, or takes it away (B14). */
export function useScheduleTask() {
  const queryClient = useQueryClient();
  return useMutation({
    // The live updates wait for it, as for a move on a board (D6).
    mutationKey: ["board-move", "my-day"],
    mutationFn: ({ taskId, time }: { taskId: string; time: ScheduleTaskRequest | null }) =>
      time
        ? api<MyDayInfo>(`/my-day/${taskId}/time`, { method: "PUT", body: time })
        : api<MyDayInfo>(`/my-day/${taskId}/time`, { method: "DELETE" }),
    // The block stands at its new place at once; a failure puts it back.
    onMutate: async ({ taskId, time }) => {
      await queryClient.cancelQueries({ queryKey: MY_DAY_KEY });
      const before = queryClient.getQueryData<MyDayInfo>(MY_DAY_KEY);
      if (before) {
        const others = before.schedule.filter((entry) => entry.taskId !== taskId);
        queryClient.setQueryData<MyDayInfo>(MY_DAY_KEY, {
          ...before,
          schedule: time ? [...others, { taskId, ...time }] : others,
        });
      }
      return { before };
    },
    onError: (_error, _change, context) => {
      if (context?.before) queryClient.setQueryData(MY_DAY_KEY, context.before);
    },
    onSuccess: (info) => {
      queryClient.setQueryData(MY_DAY_KEY, info);
    },
  });
}

/** Adding, taking off and ordering. Every answer is the whole list, which replaces the cached one. */
export function useMyDayMutations() {
  const queryClient = useQueryClient();
  /**
   * Tasks that were created for the list but could not be put on it yet, by place and title.
   * One record per entry: another entry in between does not make a new try create a task twice.
   */
  const waiting = useRef(new Map<string, string>());
  const onSuccess = (info: MyDayInfo) => {
    queryClient.setQueryData(MY_DAY_KEY, info);
    // The counter in the sidebar.
    return queryClient.invalidateQueries({ queryKey: [...VIEWS_KEY, "counts"] });
  };
  return {
    add: useMutation({
      mutationFn: (taskId: string) =>
        api<MyDayInfo>("/my-day", { method: "POST", body: { taskId } }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (taskId: string) => api<MyDayInfo>(`/my-day/${taskId}`, { method: "DELETE" }),
      onSuccess,
    }),
    order: useMutation({
      // The live updates wait for it, as for a move on a board (D6).
      mutationKey: ["board-move", "my-day"],
      mutationFn: (taskIds: string[]) =>
        api<MyDayInfo>("/my-day/order", { method: "PUT", body: { taskIds } }),
      // The rows are in their new places at once; a failure puts them back.
      onMutate: async (taskIds) => {
        await queryClient.cancelQueries({ queryKey: MY_DAY_KEY });
        const before = queryClient.getQueryData<MyDayInfo>(MY_DAY_KEY);
        if (before) {
          const byId = new Map(before.tasks.map((task) => [task.id, task]));
          queryClient.setQueryData<MyDayInfo>(MY_DAY_KEY, {
            ...before,
            tasks: taskIds.flatMap((id) => byId.get(id) ?? []),
          });
        }
        return { before };
      },
      onError: (_error, _taskIds, context) => {
        if (context?.before) queryClient.setQueryData(MY_DAY_KEY, context.before);
      },
      onSuccess,
    }),
    /**
     * A new task, noted right on the page: it goes on today's list and into the project or
     * list that was chosen, or into the inbox when none was.
     */
    create: useMutation({
      // One at a time, in the order they were typed: the line is free again at once, so the
      // next task can be sent while this one is still on its way.
      scope: { id: "my-day:create" },
      mutationFn: async ({
        title,
        projectId,
        details = {},
      }: {
        title: string;
        projectId: string | null;
        /** Day, time, priority and people from the line (B4). */
        details?: {
          due?: { date: string; time: string | null };
          priority?: TaskPriority;
          assigneeIds?: string[];
          /** The whole pasted line, where its title had to be cut (B8). */
          description?: string;
        };
      }) => {
        const target =
          projectId ??
          (
            await queryClient.query({
              queryKey: INBOX_KEY,
              queryFn: fetchInbox,
              staleTime: "static",
            })
          ).id;
        // Two steps. When the second one failed, a new try with the same title for the same
        // place takes the task that exists already instead of creating it once more.
        const key = `${target} ${title}`;
        let taskId = waiting.current.get(key);
        if (taskId === undefined) {
          const task = await api<TaskDetails>(`/projects/${target}/tasks`, {
            method: "POST",
            body: { title, ...details },
          });
          taskId = task.id;
          waiting.current.set(key, taskId);
        }
        const info = await api<MyDayInfo>("/my-day", { method: "POST", body: { taskId } });
        waiting.current.delete(key);
        // The new task as well: "Rückgängig" after pasting lines takes it back (B8).
        return { info, id: taskId };
      },
      onSuccess: ({ info }) => {
        queryClient.setQueryData(MY_DAY_KEY, info);
      },
      // Also after a failure: the task may be in the inbox already.
      onSettled: () => {
        void queryClient.invalidateQueries({ queryKey: [...VIEWS_KEY, "counts"] });
        void queryClient.invalidateQueries({ queryKey: ["board"] });
      },
    }),
  };
}
