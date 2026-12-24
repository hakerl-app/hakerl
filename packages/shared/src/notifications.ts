import { z } from "zod";

import type { UserSummary } from "./directory.js";

/**
 * The events a user is told about (D3, spec 7):
 * - REMINDER: a reminder the user set themselves has come
 * - ASSIGNED: the user was made responsible for a task
 * - MENTIONED: the user was named in a comment
 * - COMMENT: a new comment on a task the user is responsible for or created
 * - TASK_DONE, TASK_REOPENED: such a task was checked off or opened again
 * - DUE_TODAY, OVERDUE: such a task is due today, or its due date has passed
 * - APPROVAL_ASKED: the user is asked for a yes or no about a task (D13)
 * - APPROVAL_GRANTED, APPROVAL_REFUSED: the answer to such a request of the user
 * - PROJECT_ADDED: the user was given access to a project or list
 * - AI_BUDGET_WARNING, AI_BUDGET_REACHED: for admins, the monthly budget of the AI is used up
 *   to 80 %, or reached (K7)
 * - BACKUP_PROBLEM: for admins, there is no fresh backup of the server (I11)
 * - TASK_CREATED: a new task in a project; told only to the Teams channel of the project (D10)
 */
export const NOTIFICATION_TYPES = [
  "REMINDER",
  "ASSIGNED",
  "MENTIONED",
  "COMMENT",
  "TASK_DONE",
  "TASK_REOPENED",
  "DUE_TODAY",
  "OVERDUE",
  "DEADLINE",
  "APPROVAL_ASKED",
  "APPROVAL_GRANTED",
  "APPROVAL_REFUSED",
  "PROJECT_ADDED",
  "AI_BUDGET_WARNING",
  "AI_BUDGET_REACHED",
  "BACKUP_PROBLEM",
  "TASK_CREATED",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** The kinds that only admins are told about (K7, I11). */
export const ADMIN_NOTIFICATION_TYPES: readonly NotificationType[] = [
  "AI_BUDGET_WARNING",
  "AI_BUDGET_REACHED",
  "BACKUP_PROBLEM",
];

/**
 * The ways a notification reaches people (spec 7): in the app at the bell, by e-mail
 * (D4), as a push message on the user's devices (D5), and in the Teams channel of a project
 * (D10). The first three are personal; the Teams channel is shared by everybody in it.
 */
export const NOTIFICATION_CHANNELS = ["inApp", "email", "push", "teams"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

const PERSONAL = ["inApp", "email", "push"] as const satisfies readonly NotificationChannel[];

/**
 * Which channels there are for which kind: the one place that says so. The Teams channel
 * reports new, done and overdue tasks of a project (spec 7); a new task goes there only.
 */
export const CHANNELS_FOR_TYPE: Readonly<Record<NotificationType, readonly NotificationChannel[]>> =
  {
    REMINDER: PERSONAL,
    ASSIGNED: PERSONAL,
    MENTIONED: PERSONAL,
    COMMENT: PERSONAL,
    TASK_DONE: [...PERSONAL, "teams"],
    TASK_REOPENED: PERSONAL,
    DUE_TODAY: PERSONAL,
    DEADLINE: PERSONAL,
    OVERDUE: [...PERSONAL, "teams"],
    APPROVAL_ASKED: PERSONAL,
    APPROVAL_GRANTED: PERSONAL,
    APPROVAL_REFUSED: PERSONAL,
    PROJECT_ADDED: PERSONAL,
    AI_BUDGET_WARNING: PERSONAL,
    AI_BUDGET_REACHED: PERSONAL,
    BACKUP_PROBLEM: PERSONAL,
    TASK_CREATED: ["teams"],
  };

/**
 * A switch nobody has touched yet. E-mail starts off, so that nobody gets many mails at once
 * after an update. Push and Teams start on; they work only with a device or a webhook.
 */
export const CHANNEL_DEFAULTS: Readonly<Record<NotificationChannel, boolean>> = {
  inApp: true,
  email: false,
  push: true,
  teams: true,
};

/** E-mails one by one at once, or all of a day as one mail at 07:00 (D4). */
export const EMAIL_MODES = ["INSTANT", "DAILY"] as const;
export type EmailMode = (typeof EMAIL_MODES)[number];

/** An event for one user, read or unread (spec 3 and 7). */
export interface NotificationInfo {
  readonly id: string;
  readonly type: NotificationType;
  /** The task the event is about; null for an event about a project. */
  readonly taskId: string | null;
  /** The project the event is about (PROJECT_ADDED); null for an event about a task. */
  readonly projectId: string | null;
  /** Title of the task, or name of the project, at the time of the event. */
  readonly title: string;
  /** Who caused the event; null when nobody did (a due date, a reminder) or the person is gone. */
  readonly actor: UserSummary | null;
  readonly createdAt: string;
  readonly readAt: string | null;
}

/** How many notifications the user has not read yet: the number at the bell. */
export interface NotificationCount {
  readonly unread: number;
}

/** The switches of one kind: only the channels there are for it (CHANNELS_FOR_TYPE). */
export type ChannelSwitches = Readonly<Partial<Record<NotificationChannel, boolean>>>;

/**
 * Which events a user wants to be told about, and how (spec 7 and 8): one switch per
 * kind of event and channel. A switch nobody touched has the default of its channel.
 */
export interface NotificationSettings {
  readonly emailMode: EmailMode;
  /** The weekly report by e-mail (D12), Friday at 15:00. */
  readonly weekMail: boolean;
  /** Whether the admin has set up the channel; until then its switches have no effect. */
  readonly available: { readonly email: boolean; readonly push: boolean };
  /** The user's own projects with a Teams channel: the Teams switches act for these (D10). */
  readonly teamsProjects: readonly { readonly id: string; readonly name: string }[];
  /** The kinds this user can be told about; the kinds for admins only for admins. */
  readonly types: Readonly<Partial<Record<NotificationType, ChannelSwitches>>>;
}

const channelSwitchesSchema = z.strictObject(
  Object.fromEntries(
    NOTIFICATION_CHANNELS.map((channel) => [channel, z.boolean().optional()]),
  ) as Record<NotificationChannel, z.ZodOptional<z.ZodBoolean>>,
);

/**
 * PUT /api/notifications/settings: the switches that change; the others stay. A channel that
 * does not exist for a kind is refused by the server (NOTIFICATION_CHANNEL_UNAVAILABLE).
 */
export const updateNotificationSettingsSchema = z.strictObject({
  emailMode: z.enum(EMAIL_MODES).optional(),
  weekMail: z.boolean().optional(),
  types: z
    .strictObject(
      Object.fromEntries(
        NOTIFICATION_TYPES.map((type) => [type, channelSwitchesSchema.optional()]),
      ) as Record<NotificationType, z.ZodOptional<typeof channelSwitchesSchema>>,
    )
    .optional(),
});
export type UpdateNotificationSettingsRequest = z.infer<typeof updateNotificationSettingsSchema>;

/**
 * "Alle als gelesen markieren": with `upTo`, the id of the newest notification the list
 * showed, only that one and the older ones are marked. What arrived since stays unread.
 */
export const readAllNotificationsRequestSchema = z
  .strictObject({ upTo: z.uuid().optional() })
  .default({});
export type ReadAllNotificationsRequest = z.infer<typeof readAllNotificationsRequestSchema>;
