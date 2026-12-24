import { type ProjectRole, type TaskDetails, TRASH_DAYS, type TrashedTask } from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { AttachmentsStorage } from "../attachments/attachments.storage.js";
import { type AuditInput, recordAudit } from "../audit/audit-entry.js";
import { ApiError } from "../common/api-error.js";
import type { ClientInfo } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { TasksService } from "../tasks/tasks.service.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Tasks deleted before this instant are past their time in the trash. */
function cutoff(now: Date): Date {
  return new Date(now.getTime() - TRASH_DAYS * DAY_MS);
}

/**
 * The trash (A13, spec 3). Deleting a task only marks it; for 30 days everybody who
 * may edit the project can bring it back. After that, or when the owner of the project says
 * so, the task is deleted for good together with its checklist, comments and files.
 */
@Injectable()
export class TrashService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly tasks: TasksService,
    private readonly storage: AttachmentsStorage,
    private readonly live: LiveEventsService,
  ) {}

  /** The tasks in the trash of a project, most recently deleted first. */
  async list(userId: string, projectId: string, now = new Date()): Promise<TrashedTask[]> {
    await this.projects.requireRole(userId, projectId, "EDIT");
    const tasks = await this.prisma.task.findMany({
      where: { projectId, deletedAt: { gte: cutoff(now) } },
      orderBy: [{ deletedAt: "desc" }, { id: "asc" }],
      select: { id: true, title: true, deletedAt: true },
    });
    return tasks.flatMap((task) =>
      task.deletedAt
        ? [
            {
              id: task.id,
              title: task.title,
              deletedAt: task.deletedAt.toISOString(),
              purgeAt: new Date(task.deletedAt.getTime() + TRASH_DAYS * DAY_MS).toISOString(),
            },
          ]
        : [],
    );
  }

  /** Brings a task back from the trash, to where it was. */
  async restore(userId: string, taskId: string, now = new Date()): Promise<TaskDetails> {
    await this.find(userId, taskId, now);
    // Back from the trash, with its entry in the history (A12). The notifications about the
    // task were hidden while it lay there; they count in the bells again.
    await (
      await this.tasks.applyTrash(userId, taskId, false)
    )();
    return this.tasks.get(userId, taskId);
  }

  /** Deletes a task in the trash for good. Only the owner of the project may do that by hand. */
  async purge(
    userId: string,
    taskId: string,
    now = new Date(),
    client: ClientInfo = {},
  ): Promise<void> {
    const { projectId, role } = await this.find(userId, taskId, now);
    if (role !== "OWNER") {
      throw new ApiError(403, "FORBIDDEN", "Only the owner can delete a task for good");
    }
    const destroyed = await this.destroy(
      taskId,
      { deletedAt: { not: null } },
      // The id only: the title of a task is content (I5).
      { kind: "TASK_PURGED", actorId: userId, projectId, client, details: { taskId } },
    );
    // Somebody restored the task in the same moment: it is no longer in the trash.
    if (!destroyed) throw new ApiError(404, "NOT_FOUND", "Task not found");
    this.live.project(projectId, [taskId]);
  }

  /**
   * Deletes every task whose 30 days in the trash are over. Runs in the background; safe to
   * run twice or on several servers at once.
   * @returns the number of tasks deleted
   */
  async purgeExpired(now = new Date()): Promise<number> {
    // In an archived project the 30 days stand still (C5): nobody can look at its trash or
    // bring a task back, so nothing runs out there. ProjectsService.restore moves the dates.
    const overdue = { deletedAt: { lt: cutoff(now) }, project: { archivedAt: null } };
    const expired = await this.prisma.task.findMany({
      where: overdue,
      select: { id: true, projectId: true },
    });
    // The tasks deleted for good, by project: the trash panel of each changes.
    const destroyed = new Map<string, string[]>();
    let count = 0;
    try {
      for (const task of expired) {
        const entry: AuditInput = {
          kind: "TASK_PURGED",
          projectId: task.projectId,
          details: { taskId: task.id, expired: true },
        };
        if (!(await this.destroy(task.id, overdue, entry))) continue;
        count += 1;
        destroyed.set(task.projectId, [...(destroyed.get(task.projectId) ?? []), task.id]);
      }
    } finally {
      // Also when one task fails: what is gone for good is told.
      for (const [projectId, taskIds] of destroyed) this.live.project(projectId, taskIds);
    }
    return count;
  }

  /** Deletes the notes (C19) whose 30 days are over, by the same rule. */
  async purgeExpiredNotes(now = new Date()): Promise<number> {
    const { count } = await this.prisma.note.deleteMany({
      where: { deletedAt: { lt: cutoff(now) }, project: { archivedAt: null } },
    });
    return count;
  }

  /**
   * A task in the trash the user may act on: it exists, its time is not over and the user may
   * edit its project. Everything else reads as "not found" or "forbidden", like for live tasks.
   */
  private async find(
    userId: string,
    taskId: string,
    now: Date,
  ): Promise<{ projectId: string; role: ProjectRole }> {
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, deletedAt: { gte: cutoff(now) } },
      select: { projectId: true },
    });
    if (!task) throw new ApiError(404, "NOT_FOUND", "Task not found");
    const role = await this.projects.requireRole(userId, task.projectId, "EDIT", "Task not found");
    return { projectId: task.projectId, role };
  }

  /**
   * Removes the rows of a task (the database cascades to its parts), then its files.
   * @param stillInTrash checked again in the delete itself: a task that was restored a moment
   *   ago stays, and so do its files
   * @returns false when the task was not deleted
   */
  private async destroy(
    taskId: string,
    stillInTrash: Prisma.TaskWhereInput,
    audit: AuditInput,
  ): Promise<boolean> {
    const files = await this.prisma.attachment.findMany({
      where: { taskId, storageKey: { not: null } },
      select: { storageKey: true, coverKey: true },
    });
    const count = await this.prisma.$transaction(async (tx) => {
      const deleted = await tx.task.deleteMany({ where: { id: taskId, ...stillInTrash } });
      if (deleted.count > 0) await recordAudit(tx, audit);
      return deleted.count;
    });
    if (count === 0) return false;
    for (const file of files) {
      if (file.storageKey) await this.storage.remove(file.storageKey);
      // The small copy of a cover goes along (C15).
      if (file.coverKey) await this.storage.remove(file.coverKey);
    }
    return true;
  }
}
