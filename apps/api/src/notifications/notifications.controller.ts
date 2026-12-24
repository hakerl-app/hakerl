import {
  type NotificationCount,
  type NotificationInfo,
  type NotificationSettings,
  type ReadAllNotificationsRequest,
  readAllNotificationsRequestSchema,
  type UpdateNotificationSettingsRequest,
  updateNotificationSettingsSchema,
} from "@hakerl/shared";
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from "@nestjs/common";

import { Auth, type AuthContext, SessionOnly } from "../auth/auth.decorators.js";
import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { notificationVisibleWhere } from "./notification-visibility.js";
import { NotificationsService } from "./notifications.service.js";

/** Newest notifications shown at once. */
const LIMIT = 50;

const forInfo = {
  actor: { select: { id: true, name: true, initials: true } },
} satisfies Prisma.NotificationInclude;
type NotificationForInfo = Prisma.NotificationGetPayload<{ include: typeof forInfo }>;

function toInfo(notification: NotificationForInfo): NotificationInfo {
  return {
    id: notification.id,
    type: notification.type,
    taskId: notification.taskId,
    projectId: notification.projectId,
    title: notification.title,
    actor: notification.actor,
    createdAt: notification.createdAt.toISOString(),
    readAt: notification.readAt?.toISOString() ?? null,
  };
}

/**
 * The current user's notifications (D3, spec 7), newest first. Every query is bound
 * to the user's own id: somebody else's notification does not exist for them.
 *
 * A notification names a task or a project. It is shown, and counted, only while the user can
 * still see that task or project (spec 4.1): not after losing access, not while the
 * task is in the trash. One that the user wants by e-mail or push only is never at the bell.
 */
@Controller("notifications")
export class NotificationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly live: LiveEventsService,
  ) {}

  private visibleTo(user: AuthContext["user"]): Prisma.NotificationWhereInput {
    return notificationVisibleWhere(user.id, user.role);
  }

  /** What the bell lists and counts: the visible ones the user wants in the app. */
  private atTheBell(user: AuthContext["user"]): Prisma.NotificationWhereInput {
    return { ...this.visibleTo(user), showInApp: true };
  }

  @Get()
  async list(@Auth() auth: AuthContext): Promise<NotificationInfo[]> {
    const notifications = await this.prisma.notification.findMany({
      where: this.atTheBell(auth.user),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: LIMIT,
      include: forInfo,
    });
    return notifications.map(toInfo);
  }

  /** How many notifications are unread: the number at the bell. */
  @Get("count")
  async count(@Auth() auth: AuthContext): Promise<NotificationCount> {
    const unread = await this.prisma.notification.count({
      where: { ...this.atTheBell(auth.user), readAt: null },
    });
    return { unread };
  }

  /** Which kinds of events the user is told about, and on which channels. */
  @SessionOnly()
  @Get("settings")
  settings(@Auth() auth: AuthContext): Promise<NotificationSettings> {
    return this.notifications.settings(auth.user);
  }

  @SessionOnly()
  @Put("settings")
  updateSettings(
    @Auth() auth: AuthContext,
    @Body({ schema: updateNotificationSettingsSchema }) body: UpdateNotificationSettingsRequest,
  ): Promise<NotificationSettings> {
    return this.notifications.updateSettings(auth.user, body);
  }

  /**
   * Marks all own notifications as read: those the user can see right now. One that is hidden
   * (its task is in the trash, the access is gone) stays unread; should it come back, the
   * user has not seen it yet. With `upTo` the marking ends at that notification: what arrived
   * after the list was loaded stays unread as well.
   *
   * @returns how many are still unread
   */
  @Post("read-all")
  @HttpCode(200)
  async readAll(
    @Auth() auth: AuthContext,
    @Body({ schema: readAllNotificationsRequestSchema }) body: ReadAllNotificationsRequest,
  ): Promise<NotificationCount> {
    const visible = this.atTheBell(auth.user);
    let until: Date | undefined;
    if (body.upTo !== undefined) {
      const newest = await this.prisma.notification.findFirst({
        where: { ...visible, id: body.upTo },
        select: { createdAt: true },
      });
      if (!newest) throw new ApiError(404, "NOT_FOUND", "Notification not found");
      until = newest.createdAt;
    }
    const { count } = await this.prisma.notification.updateMany({
      where: { ...visible, readAt: null, ...(until ? { createdAt: { lte: until } } : {}) },
      data: { readAt: new Date() },
    });
    // The bell in the user's other tabs and devices.
    if (count > 0) this.live.me(auth.user.id);
    const unread = await this.prisma.notification.count({ where: { ...visible, readAt: null } });
    return { unread };
  }

  /**
   * Marks an own notification as read. Reading twice keeps the first time. Also one that is not
   * at the bell: a link in a mail or a push message marks what it came from.
   */
  @Post(":id/read")
  @HttpCode(200)
  async read(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<NotificationInfo> {
    const where = { id, ...this.visibleTo(auth.user) };
    const { count } = await this.prisma.notification.updateMany({
      where: { ...where, readAt: null },
      data: { readAt: new Date() },
    });
    if (count > 0) this.live.me(auth.user.id);
    const notification = await this.prisma.notification.findFirst({ where, include: forInfo });
    if (!notification) throw new ApiError(404, "NOT_FOUND", "Notification not found");
    return toInfo(notification);
  }
}
