import {
  type ApplyMergeRequest,
  type Language,
  type MergeResult,
  type MergeUndo,
  TASK_PRIORITIES,
  type TaskPriority,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { languageOfUser } from "../common/user-language.js";
import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { moveRelativeReminders } from "../reminders/reminder-times.js";
import { HistoryService } from "./history.service.js";
import { TasksService } from "./tasks.service.js";

/** What the checks of "Zusammenführen" found out about the two tasks. */
export interface MergeCheck {
  readonly targetProjectId: string;
  readonly sourceProjectId: string;
  /** Whether the AI is allowed in the project of the target and of the source (K8). */
  readonly targetAiEnabled: boolean;
  readonly sourceAiEnabled: boolean;
}

/** How long after the merge "Rückgängig" is taken: the notice of the page offers it seconds. */
const UNDO_WINDOW_MS = 60 * 60 * 1000;

/** The comment that links the two: "Zusammengeführt mit „…“ (/tasks/…)". */
/** The comment both tasks get, in the language of who merges them (J8). */
const linkComment = (title: string, id: string, language: Language) =>
  language === "de"
    ? `Zusammengeführt mit „${title}“ (/tasks/${id})`
    : `Merged with “${title}” (/tasks/${id})`;

const higher = (a: TaskPriority, b: TaskPriority): TaskPriority =>
  TASK_PRIORITIES.indexOf(a) >= TASK_PRIORITIES.indexOf(b) ? a : b;

/**
 * "Zusammenführen" (K14): two tasks become one. The target keeps living with the confirmed
 * title, description and checklist; the source is done and archived. "Rückgängig" (G5)
 * puts both back as they were.
 */
@Injectable()
export class MergeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly live: LiveEventsService,
    private readonly history: HistoryService,
  ) {}

  /**
   * The rules: two different tasks, the right to change both, both open, neither repeats,
   * not two different customers.
   *
   * @throws ApiError MERGE_SAME, NOT_FOUND / FORBIDDEN for the rights, MERGE_DONE,
   *   MERGE_RECURRING, MERGE_CUSTOMERS
   */
  async check(userId: string, targetId: string, sourceId: string): Promise<MergeCheck> {
    if (targetId === sourceId) {
      throw new ApiError(400, "MERGE_SAME", "A task cannot be merged with itself");
    }
    const target = await this.tasks.requireAccess(userId, targetId, "EDIT");
    // The source ends done and archived: the archive belongs to its own project (A17).
    const source = await this.tasks.requireHomeAccess(userId, sourceId);
    const [first, second] = await Promise.all(
      [targetId, sourceId].map((id) =>
        this.prisma.task.findUniqueOrThrow({
          where: { id },
          select: {
            id: true,
            projectId: true,
            done: true,
            archivedAt: true,
            recurrence: true,
            customerId: true,
            project: { select: { aiEnabled: true } },
          },
        }),
      ),
    );
    if (!first || !second) throw new ApiError(404, "NOT_FOUND", "Task not found");
    if (first.done || second.done || first.archivedAt || second.archivedAt) {
      throw new ApiError(409, "MERGE_DONE", "A done task cannot be merged");
    }
    if (first.recurrence !== null || second.recurrence !== null) {
      throw new ApiError(409, "MERGE_RECURRING", "A repeating task cannot be merged");
    }
    // As the user sees them: the customer of a target seen only through a further project is
    // that one's, never that of its own project (A17).
    const customerOf = async (task: typeof first) =>
      task.customerId ?? (await this.projects.inheritedCustomerId(userId, task));
    const customers = [await customerOf(first), await customerOf(second)];
    if (customers[0] && customers[1] && customers[0] !== customers[1]) {
      throw new ApiError(409, "MERGE_CUSTOMERS", "The two tasks have different customers");
    }
    return {
      targetProjectId: target.projectId,
      sourceProjectId: source.projectId,
      targetAiEnabled: first.project.aiEnabled,
      sourceAiEnabled: second.project.aiEnabled,
    };
  }

  /**
   * Merges the source into the target as the user confirmed it: title, description and
   * checklist of the proposal; responsible people and labels of both; the earlier due date
   * and the higher priority. The source is done and archived, without a notification. Both
   * get a comment with a link to the other. Comments and files stay where they are. Like the
   * proposal, it is not possible while the AI is off for one of the two projects.
   */
  async apply(
    user: { id: string },
    targetId: string,
    sourceId: string,
    confirmed: ApplyMergeRequest,
  ): Promise<MergeResult> {
    const checked = await this.check(user.id, targetId, sourceId);
    if (!checked.targetAiEnabled || !checked.sourceAiEnabled) {
      throw new ApiError(403, "AI_PROJECT_OFF", "The AI is switched off for this project");
    }
    // Who may be responsible for the target: people of any of its projects (A17), as for
    // assigning; never a test of who sees its own project.
    const people = new Set((await this.projects.peopleOfTask(targetId)).map((person) => person.id));
    /** The projects of the two tasks as they are under the lock, for the live event (D6). */
    const boards = new Set<string>();
    const language = await languageOfUser(this.prisma, user.id);
    const undo = await this.prisma.$transaction(async (tx) => {
      // Both rows are locked, in a fixed order: two merges of the same tasks at the same
      // moment wait for each other, and the second finds the source done.
      await tx.$queryRaw`SELECT id FROM tasks WHERE id IN (${targetId}::uuid, ${sourceId}::uuid) ORDER BY id FOR UPDATE`;
      const load = (id: string) =>
        tx.task.findUniqueOrThrow({
          where: { id },
          include: {
            subtasks: { orderBy: [{ position: "asc" }, { id: "asc" }] },
            assignees: true,
            labels: true,
            watchers: true,
          },
        });
      const target = await load(targetId);
      const source = await load(sourceId);
      boards.add(target.projectId).add(source.projectId);
      if (target.done || source.done || target.archivedAt || source.archivedAt) {
        throw new ApiError(409, "MERGE_DONE", "A done task cannot be merged");
      }
      const before: MergeUndo = {
        target: {
          title: target.title,
          description: target.description,
          subtasks: target.subtasks.map(({ title, done, minutes }) => ({ title, done, minutes })),
          assigneeIds: target.assignees.map((entry) => entry.userId),
          labelIds: target.labels.map((entry) => entry.labelId),
          dueDate: target.dueDate?.toISOString().slice(0, 10) ?? null,
          dueAt: target.dueAt?.toISOString() ?? null,
          startDate: target.startDate?.toISOString().slice(0, 10) ?? null,
          deadline: target.deadline?.toISOString().slice(0, 10) ?? null,
          priority: target.priority,
        },
        // The source is open and not archived: the checks above make sure of it.
        source: { done: false, doneAt: null, archivedAt: null },
        commentIds: [],
      };

      // The earlier due date of the two: the day first (the day of the user), then on the
      // same day a time before none.
      const dues = [target, source]
        .filter((task) => task.dueDate !== null)
        .sort(
          (a, b) =>
            (a.dueDate?.getTime() ?? 0) - (b.dueDate?.getTime() ?? 0) ||
            (a.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER) -
              (b.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER),
        );
      const earliest = dues[0];
      // Minutes of an item that keeps its title come along.
      const minutesOf = new Map(
        [...target.subtasks, ...source.subtasks]
          .filter((subtask) => subtask.minutes !== null)
          .map((subtask) => [subtask.title.trim().toLowerCase(), subtask.minutes]),
      );
      await tx.subtask.deleteMany({ where: { taskId: targetId } });
      await tx.subtask.createMany({
        data: confirmed.subtasks.map((subtask, position) => ({
          taskId: targetId,
          title: subtask.title,
          done: subtask.done,
          position,
          minutes: minutesOf.get(subtask.title.trim().toLowerCase()) ?? null,
        })),
      });
      await tx.taskAssignee.createMany({
        data: source.assignees
          .filter((entry) => people.has(entry.userId))
          .map((entry) => ({ taskId: targetId, userId: entry.userId })),
        skipDuplicates: true,
      });
      await tx.taskLabel.createMany({
        data: source.labels.map((entry) => ({ taskId: targetId, labelId: entry.labelId })),
        skipDuplicates: true,
      });
      // Who watched either task watches the merged one (D7).
      await tx.taskWatcher.createMany({
        data: source.watchers.map((entry) => ({ taskId: targetId, userId: entry.userId })),
        skipDuplicates: true,
      });
      await tx.task.update({
        where: { id: targetId },
        data: {
          title: confirmed.title,
          description: confirmed.description,
          priority: higher(target.priority, source.priority),
          ...(earliest ? { dueDate: earliest.dueDate, dueAt: earliest.dueAt } : {}),
          // The start never lies after the due date (A3): an earlier due date takes it away.
          ...(earliest?.dueDate &&
          target.startDate &&
          target.startDate.getTime() > earliest.dueDate.getTime()
            ? { startDate: null }
            : {}),
          // The earlier hard deadline of the two (A20): both must be kept.
          deadline: [target.deadline, source.deadline]
            .filter((day) => day !== null)
            .reduce<Date | null>((a, b) => (a === null || b < a ? b : a), null),
        },
      });
      // Reminders "so long before the due date" follow the new due date (spec 4.2).
      const now = new Date();
      if (earliest && earliest !== target)
        await moveRelativeReminders(tx, { taskId: targetId }, now);
      // Done and archived, directly: nobody is told "erledigt" for a merge.
      await tx.task.update({
        where: { id: sourceId },
        data: { done: true, doneAt: now, archivedAt: now },
      });
      const comments = await Promise.all([
        tx.comment.create({
          data: {
            taskId: targetId,
            authorId: user.id,
            body: linkComment(source.title, sourceId, language),
          },
          select: { id: true },
        }),
        tx.comment.create({
          data: {
            taskId: sourceId,
            authorId: user.id,
            body: linkComment(confirmed.title, targetId, language),
          },
          select: { id: true },
        }),
      ]);
      // The history of both (A12): where the one went, and what went into the other.
      const places = await tx.task.findMany({
        where: { id: { in: [targetId, sourceId] } },
        select: { id: true, projectId: true },
      });
      const projectOf = (id: string) => places.find((entry) => entry.id === id)?.projectId ?? "";
      await this.history.record(tx, [
        {
          taskId: targetId,
          projectId: projectOf(targetId),
          actorId: user.id,
          kind: "MERGED",
          before: { taskId: sourceId },
        },
        {
          taskId: sourceId,
          projectId: projectOf(sourceId),
          actorId: user.id,
          kind: "MERGED",
          after: { taskId: targetId },
        },
      ]);
      return { ...before, commentIds: comments.map((comment) => comment.id) };
    });
    for (const projectId of boards) this.live.project(projectId, [targetId, sourceId]);
    return { task: await this.tasks.get(user.id, targetId), undo };
  }

  /**
   * "Rückgängig" (G5): both tasks as they were before the merge, and the two comments of it
   * removed. Somebody who lost access to the project meanwhile is not put back on the task.
   */
  async undo(
    user: { id: string },
    targetId: string,
    sourceId: string,
    before: MergeUndo,
  ): Promise<MergeResult["task"]> {
    const { projectId } = await this.tasks.requireAccess(user.id, targetId, "EDIT");
    // The source comes out of the archive again: its own project's, as for the merge (A17).
    const { projectId: sourceProjectId } = await this.tasks.requireHomeAccess(user.id, sourceId);
    // Only the way back of a merge of these two, by this user, a moment ago: its two
    // comments are still there and point to each other.
    const now = Date.now();
    const links = await this.prisma.comment.findMany({
      where: { id: { in: before.commentIds }, authorId: user.id },
      select: { taskId: true, body: true, createdAt: true },
    });
    const linked = (on: string, to: string) =>
      links.some(
        (comment) =>
          comment.taskId === on &&
          comment.body.endsWith(`(/tasks/${to})`) &&
          now - comment.createdAt.getTime() <= UNDO_WINDOW_MS,
      );
    if (!linked(targetId, sourceId) || !linked(sourceId, targetId)) {
      throw new ApiError(409, "UNDO_TOO_LATE", "The merge is too long ago to take back");
    }
    // A target that repeats by now keeps its due date: the way back would break the rule.
    const { recurrence } = await this.prisma.task.findUniqueOrThrow({
      where: { id: targetId },
      select: { recurrence: true },
    });
    if (recurrence !== null) {
      throw new ApiError(409, "MERGE_RECURRING", "A repeating task cannot be merged");
    }
    const notLater = (value: string) => new Date(Math.min(new Date(value).getTime(), now));
    const people = new Set((await this.projects.peopleOfTask(targetId)).map((person) => person.id));
    const labels = new Set(
      (
        await this.prisma.label.findMany({
          where: { id: { in: before.target.labelIds } },
          select: { id: true },
        })
      ).map((label) => label.id),
    );
    await this.prisma.$transaction(async (tx) => {
      const { target, source } = before;
      await tx.subtask.deleteMany({ where: { taskId: targetId } });
      await tx.subtask.createMany({
        data: target.subtasks.map((subtask, position) => ({
          taskId: targetId,
          title: subtask.title,
          done: subtask.done,
          minutes: subtask.minutes,
          position,
        })),
      });
      await tx.taskAssignee.deleteMany({ where: { taskId: targetId } });
      await tx.taskAssignee.createMany({
        data: target.assigneeIds
          .filter((id) => people.has(id))
          .map((userId) => ({ taskId: targetId, userId })),
        skipDuplicates: true,
      });
      await tx.taskLabel.deleteMany({ where: { taskId: targetId } });
      await tx.taskLabel.createMany({
        data: target.labelIds
          .filter((id) => labels.has(id))
          .map((labelId) => ({ taskId: targetId, labelId })),
        skipDuplicates: true,
      });
      await tx.task.update({
        where: { id: targetId },
        data: {
          title: target.title,
          description: target.description,
          priority: target.priority,
          dueDate: target.dueDate === null ? null : new Date(`${target.dueDate}T00:00:00.000Z`),
          dueAt: target.dueAt === null ? null : new Date(target.dueAt),
          ...(target.startDate === undefined
            ? {}
            : {
                startDate:
                  target.startDate === null ? null : new Date(`${target.startDate}T00:00:00.000Z`),
              }),
          ...(target.deadline === undefined
            ? {}
            : {
                deadline:
                  target.deadline === null ? null : new Date(`${target.deadline}T00:00:00.000Z`),
              }),
        },
      });
      await moveRelativeReminders(tx, { taskId: targetId }, new Date());
      await tx.task.update({
        where: { id: sourceId },
        data: {
          done: source.done,
          // Only a done task has a moment of being done, and only a done task is archived (A13).
          doneAt: source.done && source.doneAt !== null ? notLater(source.doneAt) : null,
          archivedAt:
            source.done && source.archivedAt !== null ? notLater(source.archivedAt) : null,
        },
      });
      // Only the two comments of the merge, written by this user on these two tasks.
      await tx.comment.deleteMany({
        where: {
          id: { in: before.commentIds },
          authorId: user.id,
          taskId: { in: [targetId, sourceId] },
        },
      });
    });
    for (const board of new Set([projectId, sourceProjectId])) {
      this.live.project(board, [targetId, sourceId]);
    }
    return this.tasks.get(user.id, targetId);
  }
}
