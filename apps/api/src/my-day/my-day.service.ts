import {
  addDays,
  dateInZone,
  MY_DAY_LIMIT,
  MY_DAY_LOOK_BACK_DAYS,
  MY_DAY_OWN_SUGGESTIONS,
  MY_DAY_SUGGESTIONS,
  type MyDayInfo,
  type MyDayReason,
  type MyDaySuggestion,
  type ScheduleTaskRequest,
  type ViewTask,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { type Actor, forSummary, toSummary } from "../tasks/tasks.service.js";
import { ViewsService } from "../views/views.service.js";

const asDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const inOrder = [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }] as const;

/**
 * "Mein Tag" (B1, spec 4.3): per user and calendar day a list of references to tasks,
 * ordered by hand.
 *
 * - A task gets on the list only by being added; nothing appears by itself.
 * - The day is the calendar day on the clocks of the user. A new day has no lines yet, so the
 *   list is empty at midnight without any job running.
 * - Every query is bound to the user's own id: somebody else's list does not exist for them.
 * - A line shows only while the user can see its task (spec 4.1): not after losing
 *   access to the project, not while the task is in the trash or the archive.
 */
@Injectable()
export class MyDayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly views: ViewsService,
    private readonly live: LiveEventsService,
  ) {}

  /** Tasks that can stand on a list. */
  private visible(userId: string): Prisma.TaskWhereInput {
    // Also through a further project the task stands in (A17).
    return { deletedAt: null, archivedAt: null, ...this.projects.taskActiveWhere(userId) };
  }

  /** Today's list and what could be added to it. */
  async get(actor: Actor, now = new Date()): Promise<MyDayInfo> {
    const today = dateInZone(now, actor.timezone);
    const [tasks, times] = await Promise.all([
      this.tasksOf(actor, asDate(today), {}),
      this.prisma.myDayEntry.findMany({
        where: { userId: actor.id, day: asDate(today), startMinute: { not: null } },
        select: { taskId: true, startMinute: true, minutes: true },
        orderBy: [{ startMinute: "asc" }, ...inOrder],
      }),
    ]);
    // Of each group at most as many as can be needed: those on the list and those suggested for
    // an earlier reason are passed over.
    const most = tasks.length + 2 * MY_DAY_SUGGESTIONS;
    const [deadline, dueToday, overdue, lastList, assigned, noDate] = await Promise.all([
      this.views.first(actor, "planned", now, most, {
        deadline: { gte: asDate(today), lte: asDate(addDays(today, 1)) },
      }),
      this.views.first(actor, "today", now, most),
      this.views.first(actor, "overdue", now, most),
      this.lastList(actor, today),
      this.views.first(actor, "assigned", now, most, { priority: "HIGH" }),
      this.ownWithoutDate(actor),
    ]);
    const groups: readonly (readonly [MyDayReason, readonly ViewTask[]])[] = [
      ["deadline", deadline],
      ["dueToday", dueToday],
      ["overdue", overdue],
      ["lastList", lastList],
      ["assigned", assigned],
      ["noDate", noDate],
    ];
    // Each task once, for its first reason, and never one that is on the list already.
    const taken = new Set(tasks.map((task) => task.id));
    const suggestions: MyDaySuggestion[] = [];
    for (const [reason, group] of groups) {
      for (const task of group) {
        if (taken.has(task.id)) continue;
        taken.add(task.id);
        suggestions.push({ ...task, reason });
      }
    }
    const shown = new Set(tasks.map((task) => task.id));
    return {
      day: today,
      tasks,
      suggestions: suggestions.slice(0, MY_DAY_SUGGESTIONS),
      schedule: times.flatMap((line) =>
        line.startMinute !== null && line.minutes !== null && shown.has(line.taskId)
          ? [{ taskId: line.taskId, start: line.startMinute, minutes: line.minutes }]
          : [],
      ),
    };
  }

  /** Puts a task at the end of today's list. Adding it twice changes nothing. */
  async add(actor: Actor, taskId: string, now = new Date()): Promise<MyDayInfo> {
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, ...this.visible(actor.id) },
      select: { id: true },
    });
    // No access looks exactly like "does not exist".
    if (!task) throw new ApiError(404, "NOT_FOUND", "Task not found");
    const mine = { userId: actor.id, day: asDate(dateInZone(now, actor.timezone)) };
    try {
      await this.prisma.$transaction(async (tx) => {
        const lines = await tx.myDayEntry.findMany({
          where: mine,
          select: { taskId: true, position: true },
        });
        if (lines.some((line) => line.taskId === taskId)) return;
        if (lines.length >= MY_DAY_LIMIT) {
          throw new ApiError(400, "MY_DAY_FULL", `A day holds at most ${MY_DAY_LIMIT} tasks`);
        }
        const last = Math.max(-1, ...lines.map((line) => line.position));
        await tx.myDayEntry.create({ data: { ...mine, taskId, position: last + 1 } });
      });
    } catch (error) {
      // Added by another request in the same moment: it is on the list, which is all we want.
      const twice = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
      if (!twice) throw error;
    }
    this.live.me(actor.id);
    return this.get(actor, now);
  }

  /** Takes a task off today's list. A task that is not on it is no error. */
  async remove(actor: Actor, taskId: string, now = new Date()): Promise<MyDayInfo> {
    const { count } = await this.prisma.myDayEntry.deleteMany({
      where: { userId: actor.id, day: asDate(dateInZone(now, actor.timezone)), taskId },
    });
    if (count > 0) this.live.me(actor.id);
    return this.get(actor, now);
  }

  /** Sets when and how long a task of today is planned (B14), or takes its time away again. */
  async schedule(
    actor: Actor,
    taskId: string,
    time: ScheduleTaskRequest | null,
    now = new Date(),
  ): Promise<MyDayInfo> {
    const { count } = await this.prisma.myDayEntry.updateMany({
      where: {
        userId: actor.id,
        day: asDate(dateInZone(now, actor.timezone)),
        taskId,
        task: this.visible(actor.id),
      },
      data: { startMinute: time?.start ?? null, minutes: time?.minutes ?? null },
    });
    // Only what stands on today's list has a time.
    if (count === 0) throw new ApiError(404, "NOT_FOUND", "Task not found");
    this.live.me(actor.id);
    return this.get(actor, now);
  }

  /**
   * Sets the order by hand: the given tasks first, in the given order; lines that are not
   * named keep their order behind them. Ids that are not on the list are ignored, so a list
   * that changed in another window does not make the request fail.
   */
  async order(actor: Actor, taskIds: readonly string[], now = new Date()): Promise<MyDayInfo> {
    const mine = { userId: actor.id, day: asDate(dateInZone(now, actor.timezone)) };
    await this.prisma.$transaction(async (tx) => {
      const lines = await tx.myDayEntry.findMany({
        where: mine,
        orderBy: [...inOrder],
        select: { id: true, taskId: true, position: true },
      });
      const byTask = new Map(lines.map((line) => [line.taskId, line]));
      const named = [...new Set(taskIds)].flatMap((id) => byTask.get(id) ?? []);
      const first = new Set(named.map((line) => line.id));
      const next = [...named, ...lines.filter((line) => !first.has(line.id))];
      for (const [position, line] of next.entries()) {
        if (line.position === position) continue;
        await tx.myDayEntry.update({ where: { id: line.id }, data: { position } });
      }
    });
    this.live.me(actor.id);
    return this.get(actor, now);
  }

  /**
   * Takes over a plan for today (K4, K5): the named tasks stand first, in the given order;
   * those that are not on the list yet are added. Lines that are not named stay behind them
   * in their order: nothing is taken off the list. A task the user cannot see is left out,
   * so a plan that is a moment old does not fail as a whole.
   *
   * @throws ApiError MY_DAY_FULL when the list would get too long; nothing is changed then
   */
  async plan(actor: Actor, taskIds: readonly string[], now = new Date()): Promise<MyDayInfo> {
    const mine = { userId: actor.id, day: asDate(dateInZone(now, actor.timezone)) };
    const wanted = [...new Set(taskIds)];
    const change = () =>
      this.prisma.$transaction(async (tx) => {
        const visible = await tx.task.findMany({
          where: { id: { in: wanted }, ...this.visible(actor.id) },
          select: { id: true },
        });
        const allowed = new Set(visible.map((task) => task.id));
        const first = wanted.filter((id) => allowed.has(id));
        const lines = await tx.myDayEntry.findMany({
          where: mine,
          orderBy: [...inOrder],
          select: { id: true, taskId: true, position: true },
        });
        const byTask = new Map(lines.map((line) => [line.taskId, line]));
        const added = first.filter((id) => !byTask.has(id));
        if (lines.length + added.length > MY_DAY_LIMIT) {
          throw new ApiError(400, "MY_DAY_FULL", `A day holds at most ${MY_DAY_LIMIT} tasks`);
        }
        for (const [position, taskId] of first.entries()) {
          const line = byTask.get(taskId);
          if (!line) await tx.myDayEntry.create({ data: { ...mine, taskId, position } });
          else if (line.position !== position) {
            await tx.myDayEntry.update({ where: { id: line.id }, data: { position } });
          }
        }
        const named = new Set(first);
        const rest = lines.filter((line) => !named.has(line.taskId));
        for (const [offset, line] of rest.entries()) {
          const position = first.length + offset;
          if (line.position === position) continue;
          await tx.myDayEntry.update({ where: { id: line.id }, data: { position } });
        }
      });
    try {
      await change();
    } catch (error) {
      // A task of the plan was added by another request in the same moment: once more, now
      // that its line is there.
      const twice = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
      if (!twice) throw error;
      await change();
    }
    this.live.me(actor.id);
    return this.get(actor, now);
  }

  /** The tasks of one day's list in the order set by hand. */
  private async tasksOf(actor: Actor, day: Date, only: Prisma.TaskWhereInput): Promise<ViewTask[]> {
    const lines = await this.prisma.myDayEntry.findMany({
      where: { userId: actor.id, day, task: { ...this.visible(actor.id), ...only } },
      orderBy: [...inOrder],
      include: { task: { include: forSummary } },
    });
    return this.views.withProjects(
      actor,
      lines.map((line) => toSummary(line.task)),
    );
  }

  /**
   * What was on the last list before today and is still open. "Yesterday" in spec 4.3
   * means the last day the user kept a list, a few days back at most: on Monday that is Friday.
   */
  private async lastList(actor: Actor, today: string): Promise<ViewTask[]> {
    const last = await this.prisma.myDayEntry.findFirst({
      where: {
        userId: actor.id,
        day: { lt: asDate(today), gte: asDate(addDays(today, -MY_DAY_LOOK_BACK_DAYS)) },
      },
      orderBy: { day: "desc" },
      select: { day: true },
    });
    return last ? this.tasksOf(actor, last.day, { done: false }) : [];
  }

  /**
   * What the user noted in "Meine Aufgaben" without a due date, newest first (V71): no other
   * suggestion would ever name it.
   */
  private async ownWithoutDate(actor: Actor): Promise<ViewTask[]> {
    const rows = await this.prisma.task.findMany({
      where: {
        done: false,
        dueDate: null,
        deadline: null,
        deletedAt: null,
        archivedAt: null,
        project: { ownerId: actor.id, kind: "INBOX", deletedAt: null },
      },
      include: forSummary,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: MY_DAY_OWN_SUGGESTIONS,
    });
    return this.views.withProjects(actor, rows.map(toSummary));
  }
}
