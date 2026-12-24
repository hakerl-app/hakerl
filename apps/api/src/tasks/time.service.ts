import {
  addDays,
  type CreateTimeEntryRequest,
  dateInZone,
  TIME_ENTRIES_MAX,
  TIME_ENTRY_DAYS_BACK,
  type TimeEntryInfo,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { type Actor, TasksService } from "./tasks.service.js";

const forInfo = {
  user: { select: { id: true, name: true, initials: true } },
} satisfies Prisma.TimeEntryInclude;
type EntryForInfo = Prisma.TimeEntryGetPayload<{ include: typeof forInfo }>;

function toInfo(entry: EntryForInfo, userId: string): TimeEntryInfo {
  return {
    id: entry.id,
    minutes: entry.minutes,
    day: entry.day.toISOString().slice(0, 10),
    note: entry.note,
    user: entry.user,
    mine: entry.userId === userId,
    createdAt: entry.createdAt.toISOString(),
  };
}

/**
 * Time spent on a task (A16, spec 4.19): entries per person and day. Who can read the
 * task reads them; who can change the task adds own entries and deletes own entries. The task
 * keeps their sum (`logged_minutes`) along with them.
 */
@Injectable()
export class TimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly live: LiveEventsService,
  ) {}

  async list(userId: string, taskId: string): Promise<TimeEntryInfo[]> {
    await this.tasks.requireAccess(userId, taskId, "READ");
    const entries = await this.prisma.timeEntry.findMany({
      where: { taskId },
      include: forInfo,
      orderBy: [{ day: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    });
    return entries.map((entry) => toInfo(entry, userId));
  }

  async create(
    actor: Actor,
    taskId: string,
    input: CreateTimeEntryRequest,
  ): Promise<TimeEntryInfo> {
    const { projectId } = await this.tasks.requireAccess(actor.id, taskId, "EDIT");
    // A day of the past year up to today, on the clocks of the person.
    const today = dateInZone(new Date(), actor.timezone);
    if (input.day > today || input.day < addDays(today, -TIME_ENTRY_DAYS_BACK)) {
      throw new ApiError(400, "TIME_ENTRY_DAY", "The day lies in the future or too far back");
    }
    const entry = await this.prisma.$transaction(async (tx) => {
      // The row of the task is the lock: two entries at the same moment count one after the other.
      await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${taskId}::uuid FOR UPDATE`;
      if ((await tx.timeEntry.count({ where: { taskId } })) >= TIME_ENTRIES_MAX) {
        throw new ApiError(409, "TOO_MANY_TIME_ENTRIES", "The task has the most entries it can");
      }
      const created = await tx.timeEntry.create({
        data: {
          taskId,
          userId: actor.id,
          day: new Date(`${input.day}T00:00:00.000Z`),
          minutes: input.minutes,
          note: input.note === undefined || input.note === "" ? null : input.note,
        },
        include: forInfo,
      });
      await tx.task.update({
        where: { id: taskId },
        data: { loggedMinutes: { increment: input.minutes } },
      });
      return created;
    });
    this.live.project(projectId, [taskId]);
    return toInfo(entry, actor.id);
  }

  /** Deletes an own entry; the entries of others stay as they are. */
  async remove(userId: string, entryId: string): Promise<void> {
    const entry = await this.prisma.timeEntry.findUnique({
      where: { id: entryId },
      select: { taskId: true, userId: true },
    });
    if (!entry) throw new ApiError(404, "NOT_FOUND", "Time entry not found");
    const { projectId } = await this.tasks.requireAccess(
      userId,
      entry.taskId,
      "EDIT",
      "Time entry not found",
    );
    if (entry.userId !== userId) {
      throw new ApiError(403, "FORBIDDEN", "Only the person who made an entry deletes it");
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${entry.taskId}::uuid FOR UPDATE`;
      const gone = await tx.timeEntry.delete({ where: { id: entryId }, select: { minutes: true } });
      await tx.task.update({
        where: { id: entry.taskId },
        data: { loggedMinutes: { decrement: gone.minutes } },
      });
    });
    this.live.project(projectId, [entry.taskId]);
  }
}
