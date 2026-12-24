import { addDays, dateInZone, timeInZone } from "@hakerl/shared";
import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { QueueService } from "../queue/queue.service.js";
import { resolvePrefs, wantsPersonal } from "./notification-prefs.js";
import { NotificationsService } from "./notifications.service.js";

/** Name of the queue that runs the daily check for due tasks. */
export const DUE_NOTICES_JOB = "due-notices";
/** The hour of the day, on a user's own clocks, from which the check serves that user. */
const CHECK_HOUR = 7;

/** The kinds of notification the check finds. */
const KINDS = ["DUE_TODAY", "OVERDUE", "DEADLINE"] as const;
/** Time the check of one user may take. */
const CHECK_TIMEOUT_MS = 60_000;

const day = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (value: string) => new Date(`${value}T00:00:00.000Z`);

/**
 * The daily check for due dates (D3, spec 7): "Fällig heute" and "überfällig" go to
 * the responsible people of a task, and to its creator when nobody is responsible.
 *
 * Every user is served once per calendar day, at 07:00 on their own clocks. The job runs
 * every hour and takes the users whose day has reached that hour and who were not served
 * yet; so a pause of the server only delays the check, and people in other time zones get it
 * in their own morning. "Überfällig" is told once per task and due date, on the first check
 * after that day. The hard deadline (A20) is told once, on the day before it; after a pause of
 * the server, or when it was set too late for that, on the day itself.
 */
@Injectable()
export class DueNotices implements OnModuleInit {
  private readonly logger = new Logger(DueNotices.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly notifications: NotificationsService,
    private readonly queue: QueueService,
    private readonly live: LiveEventsService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: DUE_NOTICES_JOB,
      cron: "0 * * * *",
      expireInSeconds: 900,
      run: async () => {
        const told = await this.check();
        if (told > 0) this.logger.log(`Stored ${told} notification(s) about due tasks`);
      },
    });
  }

  /**
   * Serves every user whose daily check is due at `now`.
   *
   * @returns how many notifications were stored
   */
  async check(now: Date = new Date()): Promise<number> {
    const users = await this.prisma.user.findMany({
      where: { disabledAt: null },
      select: { id: true, timezone: true, dueNoticedOn: true },
    });
    let told = 0;
    for (const user of users) {
      const today = dateInZone(now, user.timezone);
      const hour = Number(timeInZone(now, user.timezone).slice(0, 2));
      if (hour < CHECK_HOUR) continue;
      if (user.dueNoticedOn && day(user.dueNoticedOn) >= today) continue;
      try {
        const stored = await this.checkFor(user.id, user.timezone, today);
        told += stored;
        // The check of this user has committed: their bell has news.
        if (stored > 0) this.live.notifications([user.id]);
      } catch (error) {
        // One user whose check fails does not hold up the others. The transaction is undone,
        // so their day is not marked as served: the next run tries again.
        this.logger.error(
          `The due check for user ${user.id} failed and waits for the next run`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return told;
  }

  /** The check of one user for their calendar day `today`. */
  private checkFor(userId: string, timezone: string, today: string): Promise<number> {
    return this.prisma.$transaction(
      async (tx) => {
        // With several servers the row of the user decides who does the check for this day.
        const claimed = await tx.user.updateMany({
          where: {
            id: userId,
            OR: [{ dueNoticedOn: null }, { dueNoticedOn: { lt: asDate(today) } }],
          },
          data: { dueNoticedOn: asDate(today) },
        });
        if (claimed.count === 0) return 0;

        // A kind the user switched off on every channel is not looked for at all.
        const silent = new Set<string>();
        for (const kind of KINDS) {
          if (!wantsPersonal((await resolvePrefs(tx, [userId], kind)).get(userId))) {
            silent.add(kind);
          }
        }
        if (KINDS.every((kind) => silent.has(kind))) return 0;

        // Open tasks the user can see, in projects that are not archived, with a due date up
        // to today: theirs when they are responsible, or when nobody is and they created it.
        const mine = {
          done: false,
          deletedAt: null,
          archivedAt: null,
          // Also through a further project the task stands in (A17).
          ...this.projects.taskActiveWhere(userId),
          OR: [{ assignees: { some: { userId } } }, { assignees: { none: {} }, creatorId: userId }],
        };
        const tasks = await tx.task.findMany({
          where: {
            ...mine,
            // A due moment is stored with its day in UTC; the user's day can be one earlier.
            dueDate: { not: null, lte: asDate(addDays(today, 1)) },
            // Imported with a due date that had already come (F3): nobody is told.
            dueQuiet: false,
          },
          select: { id: true, title: true, dueDate: true, dueAt: true },
          orderBy: [{ dueDate: "asc" }, { id: "asc" }],
        });
        const byDue = tasks.flatMap((task) => {
          // The day the task is due on the clocks of this user.
          const due = task.dueAt
            ? dateInZone(task.dueAt, timezone)
            : task.dueDate
              ? day(task.dueDate)
              : null;
          if (due === null || due > today) return [];
          const type = due === today ? ("DUE_TODAY" as const) : ("OVERDUE" as const);
          if (silent.has(type)) return [];
          // Once per task and due date: the key under which the notification is stored.
          return [{ task, type, key: `${type}:${task.id}:${userId}:${due}` }];
        });
        const deadlines = silent.has("DEADLINE")
          ? []
          : await tx.task.findMany({
              where: {
                ...mine,
                deadline: { gte: asDate(today), lte: asDate(addDays(today, 1)) },
              },
              select: { id: true, title: true, deadline: true },
              orderBy: [{ deadline: "asc" }, { id: "asc" }],
            });
        const found = [
          ...byDue,
          ...deadlines.map((task) => ({
            task,
            type: "DEADLINE" as const,
            key: `DEADLINE:${task.id}:${userId}:${task.deadline ? day(task.deadline) : ""}`,
          })),
        ];
        // What was told on an earlier day is not gone through again: an old task that stays
        // open costs one look at its key each morning, not a notification attempt.
        const stored = await tx.notification.findMany({
          where: { dedupeKey: { in: found.map((entry) => entry.key) } },
          select: { dedupeKey: true },
        });
        const known = new Set(stored.map((notification) => notification.dedupeKey));
        let told = 0;
        for (const { task, type, key } of found) {
          if (known.has(key)) continue;
          const reached = await this.notifications.notify(tx, {
            type,
            recipients: [userId],
            actorId: null,
            taskId: task.id,
            title: task.title,
            dedupeKey: () => key,
            // The tasks were selected by what the user can see.
            accessChecked: true,
          });
          told += reached.length;
        }
        return told;
      },
      // A first check can find a long list of old tasks; later ones find a few.
      { maxWait: 10_000, timeout: CHECK_TIMEOUT_MS },
    );
  }
}
