import {
  ADMIN_NOTIFICATION_TYPES,
  CHANNEL_DEFAULTS,
  CHANNELS_FOR_TYPE,
  type EmailMode,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_TYPES,
  type NotificationChannel,
  type NotificationType,
} from "@hakerl/shared";

import { liveSessionWhere } from "../auth/session-cookie.js";
import type { Prisma } from "../generated/prisma/client.js";

/**
 * The one place that says whether a user wants an event, and on which channel (spec 7
 * and 8): the stored switches, the defaults of the channels where nobody touched a switch, the
 * channels there are for a kind, and the kinds for admins only. Everything that stores a
 * notification asks here; nothing else reads `notification_settings`.
 */

type Db = Prisma.TransactionClient;

/** One switch per channel; a channel that does not exist for the kind is off. */
export type ChannelsOn = Readonly<Record<NotificationChannel, boolean>>;

/** What a user wants for one kind of event. */
export interface Prefs {
  /**
   * The channels the event goes out on: switched on, and able to deliver. E-mail and push
   * count only once the admin has set them up, push only with a device of the user; until
   * then a switch has no effect.
   */
  readonly on: ChannelsOn;
  readonly emailMode: EmailMode;
}

/** The stored switches of one kind, as `notification_settings` keeps them. */
type StoredSwitches = Readonly<Record<NotificationChannel, boolean>>;

/** The switches of a kind for one user: the stored ones, else the defaults of the channels. */
export function switchesOf(stored: StoredSwitches | undefined, type: NotificationType): ChannelsOn {
  const there = CHANNELS_FOR_TYPE[type];
  return Object.fromEntries(
    NOTIFICATION_CHANNELS.map((channel) => [
      channel,
      there.includes(channel) && (stored ? stored[channel] : CHANNEL_DEFAULTS[channel]),
    ]),
  ) as Record<NotificationChannel, boolean>;
}

/** The kinds a user with this role can be told about. */
export function kindsFor(role: "ADMIN" | "MEMBER"): NotificationType[] {
  return NOTIFICATION_TYPES.filter(
    (type) => role === "ADMIN" || !ADMIN_NOTIFICATION_TYPES.includes(type),
  );
}

/**
 * Whether a notification is stored for the user: when one of the personal channels is on.
 * The Teams channel is shared and is told by its own way (D10).
 */
export function wantsPersonal(prefs: Prefs | undefined): prefs is Prefs {
  return prefs !== undefined && (prefs.on.inApp || prefs.on.email || prefs.on.push);
}

/**
 * What each of these users wants for one kind of event, on the channels that can deliver. A
 * user whose account is locked, or who does not exist, is missing from the answer: nothing
 * reaches them on any channel.
 */
export async function resolvePrefs(
  db: Db,
  userIds: readonly string[],
  type: NotificationType,
): Promise<Map<string, Prefs>> {
  if (userIds.length === 0) return new Map();
  const [ready, users, stored, devices] = await Promise.all([
    availableChannels(db),
    db.user.findMany({
      where: { id: { in: [...userIds] }, disabledAt: null },
      select: { id: true, emailMode: true },
    }),
    db.notificationSetting.findMany({
      where: { userId: { in: [...userIds] }, type },
      select: { userId: true, inApp: true, email: true, push: true, teams: true },
    }),
    // Push reaches only somebody with a device, signed up by a session that can still be used.
    db.pushSubscription.findMany({
      where: { userId: { in: [...userIds] }, session: liveSessionWhere() },
      select: { userId: true },
      distinct: ["userId"],
    }),
  ]);
  const byUser = new Map(stored.map((row) => [row.userId, row]));
  const withDevice = new Set(devices.map((device) => device.userId));
  return new Map(
    users.map((user) => {
      const on = switchesOf(byUser.get(user.id), type);
      return [
        user.id,
        {
          on: {
            ...on,
            email: on.email && ready.email,
            push: on.push && ready.push && withDevice.has(user.id),
          },
          emailMode: user.emailMode,
        },
      ];
    }),
  );
}

/** The entries of `system_settings` a channel needs before it can deliver. */
export const CHANNEL_SETTING_KEYS = {
  /** E-mail (D4): the mail server, and the address of the app for the links in a mail. */
  email: ["mail", "app"],
  /** Push (D5): the keys of the server, switched on. */
  push: ["push"],
} as const;

/**
 * Whether the admin has set up a channel. Until then nothing is queued for it; the switches of
 * the users stay as they are and take effect once it is set up.
 */
export async function availableChannels(db: Db): Promise<{ email: boolean; push: boolean }> {
  const rows = await db.systemSetting.findMany({
    where: { key: { in: [...CHANNEL_SETTING_KEYS.email, ...CHANNEL_SETTING_KEYS.push] } },
    select: { key: true, value: true },
  });
  const byKey = new Map(rows.map((row) => [row.key, row.value]));
  return {
    email: CHANNEL_SETTING_KEYS.email.every((key) => byKey.has(key)),
    // Push is there while the admin has it switched on.
    push: CHANNEL_SETTING_KEYS.push.every(
      (key) => (byKey.get(key) as { enabled?: unknown } | undefined)?.enabled === true,
    ),
  };
}
