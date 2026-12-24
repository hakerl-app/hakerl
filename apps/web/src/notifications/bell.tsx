import type { NotificationInfo, NotificationType } from "@hakerl/shared";
import {
  AlarmClockIcon,
  ArchiveIcon,
  AtSignIcon,
  BellIcon,
  CalendarClockIcon,
  CalendarX2Icon,
  CircleCheckIcon,
  FolderPlusIcon,
  HourglassIcon,
  type LucideIcon,
  ListPlusIcon,
  MessageSquareIcon,
  RotateCcwIcon,
  SparklesIcon,
  StampIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  UserPlusIcon,
  XIcon,
} from "lucide-react";
import { Popover } from "radix-ui";
import { type MouseEvent, type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { TaskLink } from "@/tasks/task-link";

import type { FollowedState } from "./followed";
import {
  ADMIN_NOTIFICATIONS,
  adminNotificationPath,
  describeNotification,
  describeWhen,
} from "./notification-text";
import { useMarkNotifications, useNotificationCount, useNotifications } from "./queries";
import { EmptyState } from "@/components/empty-state";

const ICONS: Readonly<Record<NotificationType, LucideIcon>> = {
  REMINDER: AlarmClockIcon,
  ASSIGNED: UserPlusIcon,
  MENTIONED: AtSignIcon,
  COMMENT: MessageSquareIcon,
  TASK_DONE: CircleCheckIcon,
  TASK_REOPENED: RotateCcwIcon,
  DUE_TODAY: CalendarClockIcon,
  OVERDUE: CalendarX2Icon,
  DEADLINE: HourglassIcon,
  APPROVAL_ASKED: StampIcon,
  APPROVAL_GRANTED: ThumbsUpIcon,
  APPROVAL_REFUSED: ThumbsDownIcon,
  PROJECT_ADDED: FolderPlusIcon,
  AI_BUDGET_WARNING: SparklesIcon,
  AI_BUDGET_REACHED: SparklesIcon,
  BACKUP_PROBLEM: ArchiveIcon,
  // Told to the Teams channel only; it never stands at the bell.
  TASK_CREATED: ListPlusIcon,
};

/** The id of the bell, for surfaces that give the focus back to it. */
const BELL_ID = "notification-bell";

const ROW = "flex min-h-11 items-start gap-3 rounded-md px-3 py-2.5 text-left hover:bg-muted";

/**
 * The bell in the header (D3): the number of unread notifications, and on a click the list of
 * the newest ones. A notification leads to its task (opened over the page that is shown) or
 * to its project, and is read once it was followed. Unread ones are bold, say "ungelesen" and
 * carry a dot: never the colour alone.
 */
export function NotificationBell() {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const [open, setOpen] = useState(false);
  const count = useNotificationCount();
  const unread = count.data?.unread ?? 0;
  const list = useNotifications(open, unread);
  const { read, readAll } = useMarkNotifications();
  const panel = useRef<HTMLDivElement>(null);
  const failure = list.error ?? read.error ?? readAll.error;
  // One "now" per opening: the list does not change its words while it is read.
  const [now, setNow] = useState(() => new Date());

  const row = (notification: NotificationInfo): ReactNode => {
    const Icon = ICONS[notification.type];
    const isUnread = notification.readAt === null;
    const content = (
      <>
        <Icon aria-hidden="true" className="mt-0.5 size-4.5 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={cn("break-words", isUnread && "font-semibold")}>
            {describeNotification(t, notification, i18n.language)}
          </span>
          <span className="text-sm text-muted-foreground">
            {describeWhen(t, i18n.language, new Date(notification.createdAt), now, user.timezone)}
            {isUnread ? ` · ${t("notifications.unread")}` : ""}
          </span>
        </span>
        {isUnread ? (
          <span
            aria-hidden="true"
            data-unread-dot
            className="mt-1.5 size-2.5 shrink-0 rounded-full bg-primary"
          />
        ) : null}
      </>
    );
    // Following a notification closes the list. It is read once the user has arrived where
    // it leads (see useReadFollowedNotification): the link carries it along.
    const link = {
      className: ROW,
      onClick: () => {
        setOpen(false);
      },
      // Opened in a new tab with the middle button: followed, though not in this window.
      onAuxClick: (event: MouseEvent) => {
        if (event.button === 1 && isUnread) read.mutate(notification.id);
      },
    };
    const followed: FollowedState | undefined = isUnread
      ? { notification: notification.id }
      : undefined;
    if (notification.taskId) {
      return (
        <TaskLink
          taskId={notification.taskId}
          {...(followed ? { extraState: followed } : {})}
          {...link}
        >
          {content}
        </TaskLink>
      );
    }
    if (notification.projectId) {
      return (
        <Link to={`/projects/${notification.projectId}`} state={followed} {...link}>
          {content}
        </Link>
      );
    }
    // The AI budget or the backup: to the settings where the admin sees it.
    if (ADMIN_NOTIFICATIONS.includes(notification.type)) {
      return (
        <Link to={adminNotificationPath(notification.type)} state={followed} {...link}>
          {content}
        </Link>
      );
    }
    return <div className={ROW}>{content}</div>;
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setNow(new Date());
          // What went wrong the last time is not said again at every opening.
          read.reset();
          readAll.reset();
        }
        setOpen(next);
      }}
    >
      <Popover.Trigger asChild>
        <Button
          type="button"
          id={BELL_ID}
          variant="icon"
          className="relative"
          aria-label={
            unread > 0 ? t("notifications.bellUnread", { count: unread }) : t("notifications.bell")
          }
        >
          <BellIcon aria-hidden="true" />
          {unread > 0 ? (
            // On the shoulder of the bell itself, whatever the size of the button (V78): at its
            // corner the number would stand at the edge of the display on a phone.
            <span
              aria-hidden="true"
              data-unread
              className="absolute right-[calc(50%-1.5rem)] bottom-[calc(50%+1px)] flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-2xs leading-none font-bold text-primary-foreground"
            >
              {unread > 99 ? "99+" : unread}
            </span>
          ) : null}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={6}
          collisionPadding={8}
          ref={panel}
          aria-label={t("notifications.title")}
          // Where the focus goes when something in here had it and the list is gone.
          data-return-focus={BELL_ID}
          className="z-50 flex outline-none max-h-[min(34rem,var(--radix-popover-content-available-height))] w-[min(26rem,calc(100vw-1rem))] flex-col rounded-lg border bg-card text-foreground shadow-float"
        >
          {/* The title and the way out in one line, what is to do in the next (V79): together
              they are wider than the window, and the title would run into the button. */}
          <div className="border-b pr-1.5 pl-4">
            <div className="flex min-h-13 items-center justify-between gap-2 py-1">
              <h2>{t("notifications.title")}</h2>
              <Popover.Close asChild>
                <Button type="button" variant="icon" aria-label={t("common.close")}>
                  <XIcon aria-hidden="true" />
                </Button>
              </Popover.Close>
            </div>
            {unread > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-x-2 pb-1">
                <span className="text-sm text-muted-foreground">
                  {t("notifications.unreadCount", { count: unread })}
                </span>
                <Button
                  type="button"
                  variant="plain"
                  aria-disabled={readAll.isPending || undefined}
                  onClick={() => {
                    if (readAll.isPending) return;
                    // Up to the newest notification the list shows: what came since stays
                    // unread. The button goes away with the last unread one; the focus moves
                    // to the list before that, so that it is not lost.
                    readAll.mutate(list.data?.[0]?.id, {
                      onSuccess: () => {
                        panel.current?.focus();
                      },
                    });
                  }}
                >
                  {t("notifications.readAll")}
                </Button>
              </div>
            ) : null}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {failure ? (
              <div className="p-1.5">
                <FormError message={errorMessage(t, failure)} />
              </div>
            ) : null}
            {list.isPending ? (
              <p role="status" className="px-3 py-2.5">
                {t("common.loading")}
              </p>
            ) : null}
            {list.data?.length === 0 ? (
              <EmptyState
                className="px-2.5 py-4"
                icon={BellIcon}
                level={3}
                title={t("empty.notifications.title")}
                text={t("empty.notifications.text")}
                action={
                  <Button asChild variant="secondary">
                    <Link
                      to="/settings/notifications"
                      onClick={() => {
                        setOpen(false);
                      }}
                    >
                      {t("empty.notifications.action")}
                    </Link>
                  </Button>
                }
              />
            ) : null}
            <ul className="flex flex-col">
              {list.data?.map((notification) => (
                <li key={notification.id}>{row(notification)}</li>
              ))}
            </ul>
          </div>
          <div className="border-t p-1.5">
            <Link
              to="/settings/notifications"
              className="flex min-h-11 items-center rounded-md px-3 text-sm font-medium text-secondary-foreground hover:bg-muted"
              onClick={() => {
                setOpen(false);
              }}
            >
              {t("notifications.toSettings")}
            </Link>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
