import type {
  EmailMode,
  NotificationChannel,
  NotificationCount,
  NotificationInfo,
  NotificationSettings,
  NotificationType,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { api } from "@/api/client";

const KEY = ["notifications"] as const;
const COUNT_KEY = [...KEY, "count"] as const;
const LIST_KEY = [...KEY, "list"] as const;
const SETTINGS_KEY = [...KEY, "settings"] as const;

/**
 * How many notifications are unread: the number at the bell (D3). The live connection asks
 * again at once (D6); every minute and on focus it is asked anyway, in case it is down.
 */
export function useNotificationCount() {
  return useQuery({
    queryKey: COUNT_KEY,
    queryFn: () => api<NotificationCount>("/notifications/count"),
    refetchInterval: 60_000,
  });
}

/**
 * The newest notifications, loaded once the list is opened. While it is open it follows the
 * counter: when the number of unread ones changes, the list is asked for again, so that the
 * two never tell different stories.
 */
export function useNotifications(open: boolean, unread: number) {
  const query = useQuery({
    queryKey: LIST_KEY,
    queryFn: () => api<NotificationInfo[]>("/notifications"),
    enabled: open,
  });
  const { refetch } = query;
  const known = useRef(unread);
  useEffect(() => {
    if (known.current === unread) return;
    known.current = unread;
    if (open) void refetch();
  }, [open, unread, refetch]);
  return query;
}

/** Marking one notification or all of them as read; list and counter follow. */
export function useMarkNotifications() {
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: KEY });
  return {
    read: useMutation({
      mutationFn: (id: string) =>
        api<NotificationInfo>(`/notifications/${id}/read`, { method: "POST" }),
      onSuccess,
    }),
    readAll: useMutation({
      /** @param upTo the newest notification the list shows: what came later stays unread */
      mutationFn: (upTo: string | undefined) =>
        api<NotificationCount>("/notifications/read-all", {
          method: "POST",
          ...(upTo === undefined ? {} : { body: { upTo } }),
        }),
      onSuccess,
    }),
  };
}

/** Which kinds of events the user is told about, on which channels (spec 7 and 8). */
export function useNotificationSettings() {
  return useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: () => api<NotificationSettings>("/notifications/settings"),
  });
}

const UPDATE_KEY = [...SETTINGS_KEY, "update"] as const;

/** One switch: a kind of event on one channel. */
interface Change {
  readonly type: NotificationType;
  readonly channel: NotificationChannel;
  readonly on: boolean;
}

/** The settings with one switch set as asked. */
function withSwitch(settings: NotificationSettings, { type, channel, on }: Change) {
  return {
    ...settings,
    types: { ...settings.types, [type]: { ...settings.types[type], [channel]: on } },
  };
}

/**
 * Changes one switch. The page shows the choice at once. The changes reach the server one
 * after the other, each with its own switch only; a change that fails takes back that one
 * switch and nothing else. A failure stays on the page until the next change, also when a
 * later change was saved.
 */
export function useUpdateNotificationSettings() {
  const queryClient = useQueryClient();
  const [failure, setFailure] = useState<unknown>(null);
  const set = (change: Change) => {
    queryClient.setQueryData<NotificationSettings>(SETTINGS_KEY, (current) =>
      current ? withSwitch(current, change) : current,
    );
  };
  const { mutate } = useMutation({
    mutationKey: UPDATE_KEY,
    scope: { id: "notification-settings" },
    mutationFn: ({ type, channel, on }: Change) =>
      api<NotificationSettings>("/notifications/settings", {
        method: "PUT",
        body: { types: { [type]: { [channel]: on } } },
      }),
    onSuccess: (settings) => {
      // The answer holds every switch as the server has it now. While further changes wait
      // to be sent, it would take their choice back for a moment: the last answer counts.
      if (queryClient.isMutating({ mutationKey: UPDATE_KEY }) === 1) {
        queryClient.setQueryData(SETTINGS_KEY, settings);
      }
    },
    onError: (error, change) => {
      setFailure(error);
      set({ ...change, on: !change.on });
    },
  });
  /** What belongs to e-mail as a whole: when they come, and the weekly report (D12). */
  type MailChoice = Partial<Pick<NotificationSettings, "emailMode" | "weekMail">>;
  const { mutate: saveMail } = useMutation({
    mutationKey: UPDATE_KEY,
    scope: { id: "notification-settings" },
    mutationFn: (choice: MailChoice) =>
      api<NotificationSettings>("/notifications/settings", { method: "PUT", body: choice }),
    onSuccess: (settings) => {
      if (queryClient.isMutating({ mutationKey: UPDATE_KEY }) === 1) {
        queryClient.setQueryData(SETTINGS_KEY, settings);
      }
    },
  });
  const setMail = (choice: MailChoice) => {
    queryClient.setQueryData<NotificationSettings>(SETTINGS_KEY, (current) =>
      current ? { ...current, ...choice } : current,
    );
  };
  /** Shown at once, taken back when it fails. */
  const changeMail = (choice: MailChoice, before: MailChoice) => {
    setFailure(null);
    void queryClient.cancelQueries({ queryKey: SETTINGS_KEY });
    setMail(choice);
    saveMail(choice, {
      onError: (error) => {
        setFailure(error);
        setMail(before);
      },
    });
  };
  return {
    failure,
    /** "Sofort" or "Täglich um 7 Uhr". */
    changeMode: (emailMode: EmailMode, before: EmailMode) => {
      changeMail({ emailMode }, { emailMode: before });
    },
    changeWeekMail: (weekMail: boolean) => {
      changeMail({ weekMail }, { weekMail: !weekMail });
    },
    change: (type: NotificationType, channel: NotificationChannel, on: boolean) => {
      setFailure(null);
      // An answer to an older question must not overwrite the choice.
      void queryClient.cancelQueries({ queryKey: SETTINGS_KEY });
      set({ type, channel, on });
      mutate({ type, channel, on });
    },
  };
}
