import {
  type CreateReminderRequest,
  relativeReminderInstant,
  type ReminderInfo,
  REMINDERS_PER_TASK,
  zonedTimeToInstant,
} from "@hakerl/shared";
import { Injectable, Logger } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma, type Reminder } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { resolvePrefs, wantsPersonal } from "../notifications/notification-prefs.js";
import { type NotificationRow, storeNotifications } from "../notifications/notification-store.js";
import { ProjectsService } from "../projects/projects.service.js";
import { type Actor, TasksService } from "../tasks/tasks.service.js";
import { statusFor } from "./reminder-times.js";

/** Due reminders handled in one transaction. Small, so that no transaction runs long. */
const PORTION = 50;
/** Longest time one portion may take before the database gives it up. */
const PORTION_TIMEOUT_MS = 20_000;
/** A run stops taking new portions after this time; the job itself may run for two minutes. */
const RUN_BUDGET_MS = 45_000;

/** What one portion of deliverDue did. */
interface Portion {
  /** The number of notifications created. */
  readonly sent: number;
  /** The owners who got a notification. */
  readonly told: readonly string[];
  /** The owners whose reminders changed their state (SENT or EXPIRED). */
  readonly owners: readonly string[];
}

function toInfo(reminder: Reminder): ReminderInfo {
  return {
    id: reminder.id,
    taskId: reminder.taskId,
    kind: reminder.kind,
    offsetMinutes: reminder.offsetMinutes,
    remindAt: reminder.remindAt?.toISOString() ?? null,
    status: reminder.status,
  };
}

/**
 * Reminders (A4, spec 4.2). A reminder belongs to the user who set it: only they see,
 * change or receive it. Setting one needs nothing more than being allowed to read the task.
 */
@Injectable()
export class RemindersService {
  private readonly logger = new Logger(RemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly live: LiveEventsService,
  ) {}

  /** The current user's reminders on a task, earliest first; reminders without a time last. */
  async list(userId: string, taskId: string): Promise<ReminderInfo[]> {
    await this.tasks.requireAccess(userId, taskId, "READ");
    const reminders = await this.prisma.reminder.findMany({
      where: { taskId, userId },
      orderBy: [{ remindAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
    });
    return reminders.map(toInfo);
  }

  async create(
    actor: Actor,
    taskId: string,
    input: CreateReminderRequest,
    now = new Date(),
  ): Promise<ReminderInfo> {
    await this.tasks.requireAccess(actor.id, taskId, "READ");
    // A reminder would never fire while the task is put aside with an archived project (see
    // deliverPortion): say so now. A task in an active further project is not (A17).
    const active = await this.prisma.task.count({
      where: { id: taskId, ...this.projects.taskActiveWhere(actor.id) },
    });
    if (active === 0) {
      throw new ApiError(409, "PROJECT_ARCHIVED", "The project is archived; restore it first");
    }
    const existing = await this.prisma.reminder.count({ where: { taskId, userId: actor.id } });
    if (existing >= REMINDERS_PER_TASK) {
      throw new ApiError(400, "TOO_MANY_REMINDERS", "Too many reminders on this task", {
        max: REMINDERS_PER_TASK,
      });
    }

    if (input.kind === "ABSOLUTE") {
      const remindAt = zonedTimeToInstant(input.at.date, input.at.time, actor.timezone);
      if (remindAt.getTime() <= now.getTime()) {
        throw new ApiError(400, "REMINDER_IN_PAST", "The time of the reminder is in the past");
      }
      const created = await this.prisma.reminder.create({
        data: { taskId, userId: actor.id, kind: "ABSOLUTE", remindAt },
      });
      this.live.me(actor.id);
      return toInfo(created);
    }

    const task = await this.prisma.task.findUniqueOrThrow({
      where: { id: taskId },
      select: { dueDate: true, dueAt: true },
    });
    const remindAt = relativeReminderInstant(
      { dueDate: task.dueDate?.toISOString().slice(0, 10) ?? null, dueAt: task.dueAt },
      input.offsetMinutes,
      actor.timezone,
    );
    const created = await this.prisma.reminder.create({
      data: {
        taskId,
        userId: actor.id,
        kind: "RELATIVE",
        offsetMinutes: input.offsetMinutes,
        remindAt,
        ...statusFor(remindAt, now),
      },
    });
    this.live.me(actor.id);
    return toInfo(created);
  }

  /** Removes an own reminder. Somebody else's reminder does not exist for the user. */
  async remove(userId: string, reminderId: string): Promise<void> {
    const { count } = await this.prisma.reminder.deleteMany({ where: { id: reminderId, userId } });
    if (count === 0) throw new ApiError(404, "NOT_FOUND", "Reminder not found");
    this.live.me(userId);
  }

  /**
   * Turns every reminder whose time has come into exactly one notification for its owner.
   *
   * Runs once a minute in the background queue, in small portions. Claiming a portion and
   * writing its notifications happen in one transaction: after a crash nothing is half done
   * and the next run starts over; two servers running at once take different reminders
   * (SKIP LOCKED).
   *
   * One reminder that cannot be handled must not hold up the others: it is left out for this
   * run, logged, and tried again by the next run.
   *
   * No notification, and the reminder expires, when the task is done or in the trash, or when
   * the owner has lost access to the project or their account (spec 4.1).
   * @param budgetMs how long one run may go on; what is left waits for the next run
   * @returns the number of notifications created
   */
  async deliverDue(now = new Date(), budgetMs = RUN_BUDGET_MS): Promise<number> {
    const stopAt = Date.now() + budgetMs;
    const leftOut: string[] = [];
    let sent = 0;
    let size = PORTION;
    while (Date.now() < stopAt) {
      const claimed: string[] = [];
      try {
        const portion = await this.deliverPortion(now, size, leftOut, claimed);
        sent += portion.sent;
        // The portion has committed: tell the owners' browsers.
        this.live.notifications(portion.told);
        for (const owner of new Set(portion.owners)) this.live.me(owner);
        if (claimed.length === 0) break;
        size = PORTION;
      } catch (error) {
        // Not even the claim worked: the database is in trouble, the queue logs the failure.
        if (claimed.length === 0) throw error;
        if (size > 1) {
          // One of them fails. Go on one by one until it is found.
          size = 1;
          continue;
        }
        leftOut.push(...claimed);
        this.logger.error(
          `Reminder ${claimed.join(", ")} could not be delivered and waits for the next run`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return sent;
  }

  /**
   * One transaction of deliverDue: up to `size` due reminders.
   * @param leftOut reminders that failed earlier in this run
   * @param claimed filled with the reminders this portion took, also when it fails
   */
  private deliverPortion(
    now: Date,
    size: number,
    leftOut: readonly string[],
    claimed: string[],
  ): Promise<Portion> {
    return this.prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM reminders
          WHERE status = 'PENDING' AND remind_at <= ${now}
            ${leftOut.length > 0 ? Prisma.sql`AND id NOT IN (${Prisma.join(leftOut.map((id) => Prisma.sql`${id}::uuid`))})` : Prisma.empty}
          ORDER BY remind_at
          LIMIT ${size}
          FOR UPDATE SKIP LOCKED`;
        claimed.push(...rows.map((row) => row.id));
        if (claimed.length === 0) return { sent: 0, told: [], owners: [] };

        // A waiting reminder may still carry the notification of an earlier firing, when it
        // was set anew in the very moment it fired. The link is unique: let it go first.
        await tx.notification.updateMany({
          where: { reminderId: { in: claimed } },
          data: { reminderId: null },
        });
        const reminders = await tx.reminder.findMany({
          where: { id: { in: claimed } },
          select: {
            id: true,
            userId: true,
            task: {
              select: {
                id: true,
                title: true,
                done: true,
                deletedAt: true,
                projectId: true,
              },
            },
          },
        });
        // People who switched the kind "Erinnerung" off on every channel, or whose account is
        // locked, are not reminded (spec 7): their reminder is over when its time
        // comes, like one that reaches nobody.
        const prefs = await resolvePrefs(
          tx,
          reminders.map((reminder) => reminder.userId),
          "REMINDER",
        );
        const reached: NotificationRow[] = [];
        for (const reminder of reminders) {
          const { task } = reminder;
          const reachable =
            wantsPersonal(prefs.get(reminder.userId)) &&
            !task.done &&
            task.deletedAt === null &&
            // Seen through its own project or a further one that is not archived (A17): an
            // archived project puts its tasks aside with their reminders (C5).
            (await tx.task.count({
              where: { id: task.id, ...this.projects.taskActiveWhere(reminder.userId) },
            })) > 0;
          if (reachable) {
            reached.push({
              userId: reminder.userId,
              taskId: task.id,
              title: task.title,
              reminderId: reminder.id,
            });
          }
          await tx.reminder.update({
            where: { id: reminder.id },
            data: { status: reachable ? "SENT" : "EXPIRED", handledAt: now },
          });
        }
        const stored = await storeNotifications(tx, "REMINDER", reached, prefs);
        const sent = stored.length;
        const told = stored.map((notification) => notification.userId);
        return { sent, told, owners: reminders.map((reminder) => reminder.userId) };
      },
      { maxWait: 10_000, timeout: PORTION_TIMEOUT_MS },
    );
  }
}
