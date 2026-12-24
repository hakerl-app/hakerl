import {
  CHANNEL_DEFAULTS,
  CHANNELS_FOR_TYPE,
  type ChannelSwitches,
  mondayOf,
  type NotificationChannel,
  type NotificationSettings,
  type NotificationType,
  type UpdateNotificationSettingsRequest,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { projectAccessibleWhere, taskVisibleWhere } from "../projects/project-access.js";
import {
  availableChannels,
  kindsFor,
  resolvePrefs,
  switchesOf,
  wantsPersonal,
} from "./notification-prefs.js";
import { storeNotifications } from "./notification-store.js";
import { weekMailTime } from "./week-mail-time.js";

/** The user whose switches are read or changed. */
interface SettingsOwner {
  readonly id: string;
  readonly role: "ADMIN" | "MEMBER";
}

/** Something that happened and that people are told about (spec 7). */
export interface NotificationEvent {
  readonly type: NotificationType;
  /**
   * Who is to be told, by the rule of the event. Left out are: doubles, the person who caused
   * the event, people whose account is locked, people who switched this kind of event off on
   * every channel, and people who cannot see the task or project at this moment
   * (spec 4.1). An empty reference (the creator of a task whose account was deleted,
   * I6) tells nobody.
   */
  readonly recipients: readonly (string | null)[];
  /** Who caused the event; nobody is told about what they did themselves. */
  readonly actorId: string | null;
  /** The task the event is about. */
  readonly taskId?: string;
  /** The project the event is about, when it is about no task. */
  readonly projectId?: string;
  /** Title of the task or name of the project, as it is now. */
  readonly title: string;
  /**
   * For events found by a check that runs again and again: a key per recipient under which
   * the event is stored only once. Example: "due:<task>:<user>:2026-11-27".
   */
  readonly dedupeKey?: (userId: string) => string;
  /**
   * True when the caller has already made sure that every recipient can see the task or
   * project (the daily check selects by access): saves asking again for every task.
   */
  readonly accessChecked?: boolean;
}

/**
 * Notifications in the app (D3). Whatever causes an event calls notify() inside its own
 * transaction, so the change and its notifications happen together or not at all.
 *
 * A notification never carries content to somebody without access (spec 4.1), at two
 * moments: nothing is stored for a person who cannot see the task or project when the event
 * happens, and what is stored is shown only while the person can still see it (see
 * NotificationsController).
 */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly live: LiveEventsService,
  ) {}

  /**
   * Stores one notification per recipient of the event.
   *
   * @returns the ids of the people for whom a notification was stored
   */
  async notify(tx: Prisma.TransactionClient, event: NotificationEvent): Promise<string[]> {
    const wanted = [...new Set(event.recipients)].filter(
      (userId): userId is string => userId !== null && userId !== event.actorId,
    );
    if (wanted.length === 0) return [];
    const prefs = await resolvePrefs(tx, wanted, event.type);
    const awake = wanted.filter((userId) => wantsPersonal(prefs.get(userId)));
    const users = event.accessChecked ? awake : await this.withAccess(tx, event, awake);
    if (users.length === 0) return [];
    const stored = await storeNotifications(
      tx,
      event.type,
      users.map((userId) => ({
        userId,
        taskId: event.taskId ?? null,
        projectId: event.projectId ?? null,
        actorId: event.actorId,
        title: event.title,
        dedupeKey: event.dedupeKey?.(userId) ?? null,
      })),
      prefs,
    );
    return stored.map((notification) => notification.userId);
  }

  /** Those of the people who can see the task or project of the event right now. */
  private async withAccess(
    tx: Prisma.TransactionClient,
    event: NotificationEvent,
    userIds: readonly string[],
  ): Promise<string[]> {
    if (userIds.length === 0) return [];
    const { taskId, projectId } = event;
    // An event about neither a task nor a project carries no content to protect.
    if (!taskId && !projectId) return [...userIds];
    const seen = await Promise.all(
      userIds.map(async (userId) => {
        // A task is seen through its own project or a further one (A17).
        const count = taskId
          ? await tx.task.count({ where: { id: taskId, ...taskVisibleWhere(userId) } })
          : await tx.project.count({
              where: { id: projectId ?? "", ...projectAccessibleWhere(userId) },
            });
        return count > 0 ? userId : null;
      }),
    );
    return seen.filter((userId) => userId !== null);
  }

  /**
   * The switches of a user, per kind and channel, with the defaults where nothing was touched.
   * Each kind carries only the channels there are for it; the kinds for admins only go to admins.
   */
  async settings(user: SettingsOwner): Promise<NotificationSettings> {
    const [stored, owner, available, teamsProjects] = await Promise.all([
      this.prisma.notificationSetting.findMany({
        where: { userId: user.id },
        select: { type: true, inApp: true, email: true, push: true, teams: true },
      }),
      this.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { emailMode: true, weekMail: true },
      }),
      availableChannels(this.prisma),
      // The own projects with a Teams channel: the Teams switches act for these (D10).
      this.prisma.project.findMany({
        where: {
          ownerId: user.id,
          teamsWebhookSealed: { not: null },
          archivedAt: null,
          deletedAt: null,
        },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
    ]);
    const byType = new Map(stored.map((row) => [row.type, row]));
    const types = Object.fromEntries(
      kindsFor(user.role).map((type) => {
        const on = switchesOf(byType.get(type), type);
        return [
          type,
          Object.fromEntries(CHANNELS_FOR_TYPE[type].map((channel) => [channel, on[channel]])),
        ];
      }),
    ) as NotificationSettings["types"];
    return {
      emailMode: owner.emailMode,
      weekMail: owner.weekMail,
      available,
      teamsProjects,
      types,
    };
  }

  /**
   * Changes the switches named in the request; the others stay as they are. A channel that
   * does not exist for a kind, or a kind the user is never told about, is refused as a whole.
   */
  async updateSettings(
    user: SettingsOwner,
    changes: UpdateNotificationSettingsRequest,
  ): Promise<NotificationSettings> {
    const allowed = kindsFor(user.role);
    const named = Object.entries(changes.types ?? {}) as [NotificationType, ChannelSwitches][];
    for (const [type, switches] of named) {
      const channels = Object.keys(switches) as NotificationChannel[];
      if (
        !allowed.includes(type) ||
        channels.some((channel) => !CHANNELS_FOR_TYPE[type].includes(channel))
      ) {
        throw new ApiError(
          400,
          "NOTIFICATION_CHANNEL_UNAVAILABLE",
          `There is no such channel for ${type}`,
        );
      }
    }
    await this.prisma.$transaction(async (tx) => {
      for (const [type, switches] of named) {
        if (Object.keys(switches).length === 0) continue;
        await tx.notificationSetting.upsert({
          where: { userId_type: { userId: user.id, type } },
          create: { userId: user.id, type, ...CHANNEL_DEFAULTS, ...switches },
          update: switches,
        });
      }
      if (changes.emailMode !== undefined) {
        await tx.user.update({ where: { id: user.id }, data: { emailMode: changes.emailMode } });
        // Back to "Sofort": what waited for the daily mail goes now.
        if (changes.emailMode === "INSTANT") {
          await tx.notificationDelivery.updateMany({
            where: { state: "DIGEST", notification: { userId: user.id } },
            data: { state: "PENDING", nextAttemptAt: new Date() },
          });
        }
      }
      if (changes.weekMail !== undefined) await this.setWeekMail(tx, user.id, changes.weekMail);
    });
    this.live.me(user.id);
    return this.settings(user);
  }

  /** Switched on after this week's time, the first report comes next Friday, not at once. */
  private async setWeekMail(tx: Prisma.TransactionClient, userId: string, on: boolean) {
    const before = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { weekMail: true, timezone: true },
    });
    if (before.weekMail === on) return;
    const { today, reached } = weekMailTime(new Date(), before.timezone);
    await tx.user.update({
      where: { id: userId },
      data: {
        weekMail: on,
        ...(on && reached ? { weekMailSentOn: new Date(`${mondayOf(today)}T00:00:00.000Z`) } : {}),
      },
    });
  }
}
