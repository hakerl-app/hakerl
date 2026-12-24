import type { CommentInfo, CommentRequest, ProjectRole } from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { type EventVia, HistoryService } from "../tasks/history.service.js";
import { TasksService } from "../tasks/tasks.service.js";

/** One answer for "no such comment" and "a comment you may not know about". */
const NOT_FOUND = "Comment not found";
/** A way back of a moment ago (E4): comments of the last hour, as for a check-off. */
const OWN_WAY_BACK_MS = 60 * 60 * 1000;

const forInfo = {
  author: { select: { id: true, name: true, initials: true } },
  mentions: { select: { userId: true, name: true }, orderBy: { name: "asc" } },
} satisfies Prisma.CommentInclude;
type CommentForInfo = Prisma.CommentGetPayload<{ include: typeof forInfo }>;

function toInfo(comment: CommentForInfo, userId: string, role: ProjectRole): CommentInfo {
  const own = comment.authorId === userId;
  return {
    id: comment.id,
    taskId: comment.taskId,
    body: comment.body,
    author: comment.author,
    mentions: comment.mentions.map((mention) => ({ id: mention.userId, name: mention.name })),
    createdAt: comment.createdAt.toISOString(),
    editedAt: comment.editedAt?.toISOString() ?? null,
    canEdit: own && role !== "READ",
    canDelete: role === "OWNER" || (own && role !== "READ"),
  };
}

/**
 * Comments on tasks (A11). They inherit the rights of the task: reading needs any role in the
 * project, writing needs "Bearbeiten". Only the author changes a comment; the author and the
 * owner of the project may remove it. People can only be mentioned when they have access to
 * the project (spec 4.1), so nobody learns about a task they cannot open.
 */
@Injectable()
export class CommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly notifications: NotificationsService,
    private readonly live: LiveEventsService,
    private readonly history: HistoryService,
  ) {}

  /** The comments of a task, oldest first. */
  async list(userId: string, taskId: string): Promise<CommentInfo[]> {
    const { role } = await this.tasks.requireAccess(userId, taskId, "READ");
    const comments = await this.prisma.comment.findMany({
      where: { taskId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: forInfo,
    });
    return comments.map((comment) => toInfo(comment, userId, role));
  }

  async create(userId: string, taskId: string, input: CommentRequest): Promise<CommentInfo> {
    const { projectId, role } = await this.tasks.requireAccess(userId, taskId, "EDIT");
    const mentions = await this.mentions(taskId, input);
    const { comment, told } = await this.prisma.$transaction((tx) =>
      this.write(tx, { userId, taskId, projectId, body: input.body, mentions }),
    );
    this.live.project(projectId, [taskId]);
    this.live.notifications(told);
    return toInfo(comment, userId, role);
  }

  /**
   * A comment written by a button or a rule (E3, E4) in the name of who set it off, in the
   * transaction of its other steps. It mentions nobody. The caller has checked the right to
   * edit the task and tells the boards and bells once the transaction has committed.
   * @returns the new comment's id and who was told of it
   */
  async applyCreate(
    tx: Prisma.TransactionClient,
    write: { userId: string; taskId: string; projectId: string; body: string; via: EventVia },
  ): Promise<{ id: string; told: string[] }> {
    const { comment, told } = await this.write(tx, { ...write, mentions: [] });
    return { id: comment.id, told };
  }

  /**
   * The way back of a button (E4): the comments it wrote a moment ago go again. Only the
   * user's own comments on this task of the last hour; others stay. Runs in the transaction
   * of the way back; the caller tells the boards once it has committed.
   * @returns how many went
   */
  async applyRemoveOwn(
    tx: Prisma.TransactionClient,
    remove: { userId: string; taskId: string; projectId: string; commentIds: readonly string[] },
  ): Promise<number> {
    if (remove.commentIds.length === 0) return 0;
    const own = await tx.comment.findMany({
      where: {
        id: { in: [...remove.commentIds] },
        taskId: remove.taskId,
        authorId: remove.userId,
        createdAt: { gte: new Date(Date.now() - OWN_WAY_BACK_MS) },
      },
      select: { id: true },
    });
    if (own.length === 0) return 0;
    await tx.comment.deleteMany({ where: { id: { in: own.map((comment) => comment.id) } } });
    await this.history.record(
      tx,
      own.map(() => ({
        taskId: remove.taskId,
        projectId: remove.projectId,
        actorId: remove.userId,
        kind: "COMMENT_REMOVED" as const,
      })),
    );
    return own.length;
  }

  /** Writes a comment, its entry in the history and the notifications about it. */
  private async write(
    tx: Prisma.TransactionClient,
    write: {
      userId: string;
      taskId: string;
      projectId: string;
      body: string;
      mentions: { userId: string; name: string }[];
      via?: EventVia;
    },
  ): Promise<{ comment: CommentForInfo; told: string[] }> {
    const { userId, taskId, projectId, mentions } = write;
    const created = await tx.comment.create({
      data: { taskId, authorId: userId, body: write.body, mentions: { create: mentions } },
      include: forInfo,
    });
    // The history (A12) says that there is a comment, never what it says.
    await this.history.record(tx, [
      { taskId, projectId, actorId: userId, kind: "COMMENT_ADDED", via: write.via },
    ]);
    // Who is told (spec 7): the people named in the comment that they were named;
    // the creator of the task and the responsible people that there is a new comment.
    // Somebody who was told that they were named hears of the comment that way, not twice.
    // Somebody who has that kind switched off still hears of the comment itself.
    const task = await tx.task.findUniqueOrThrow({
      where: { id: taskId },
      select: {
        title: true,
        creatorId: true,
        assignees: { select: { userId: true } },
        watchers: { select: { userId: true } },
      },
    });
    const named = new Set(
      await this.notifications.notify(tx, {
        type: "MENTIONED",
        recipients: mentions.map((mention) => mention.userId),
        actorId: userId,
        taskId,
        title: task.title,
      }),
    );
    const commented = await this.notifications.notify(tx, {
      type: "COMMENT",
      // The creator, the responsible people and who watches the task (D7).
      recipients: [
        task.creatorId,
        ...task.assignees.map((assignee) => assignee.userId),
        ...task.watchers.map((watcher) => watcher.userId),
      ].filter((person) => person === null || !named.has(person)),
      actorId: userId,
      taskId,
      title: task.title,
    });
    return { comment: created, told: [...named, ...commented] };
  }

  /** Changes the text of an own comment and marks it as edited. */
  async update(userId: string, commentId: string, input: CommentRequest): Promise<CommentInfo> {
    const { comment, projectId, role } = await this.find(userId, commentId);
    if (comment.authorId !== userId) {
      throw new ApiError(403, "FORBIDDEN", "Only the author can change a comment");
    }
    const mentions = await this.mentions(comment.taskId, input, comment.mentions);
    const { updated, told } = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.comment.update({
        where: { id: commentId },
        data: {
          body: input.body,
          editedAt: new Date(),
          mentions: { deleteMany: {}, create: mentions },
        },
        include: forInfo,
      });
      // Somebody who is named only now is told so; the others were told when it was written.
      const before = new Set(comment.mentions.map((mention) => mention.userId));
      const task = await tx.task.findUniqueOrThrow({
        where: { id: comment.taskId },
        select: { title: true },
      });
      const named = await this.notifications.notify(tx, {
        type: "MENTIONED",
        recipients: mentions.map((mention) => mention.userId).filter((id) => !before.has(id)),
        actorId: userId,
        taskId: comment.taskId,
        title: task.title,
      });
      return { updated: changed, told: named };
    });
    this.live.project(projectId, [comment.taskId]);
    this.live.notifications(told);
    return toInfo(updated, userId, role);
  }

  /** Removes a comment for good; comments have no trash of their own. */
  async remove(userId: string, commentId: string): Promise<void> {
    const { comment, projectId, role } = await this.find(userId, commentId);
    if (comment.authorId !== userId && role !== "OWNER") {
      throw new ApiError(403, "FORBIDDEN", "Only the author or the owner can remove a comment");
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.comment.delete({ where: { id: commentId } });
      await this.history.record(tx, [
        { taskId: comment.taskId, projectId, actorId: userId, kind: "COMMENT_REMOVED" },
      ]);
    });
    this.live.project(projectId, [comment.taskId]);
  }

  /** A comment the user may change in principle: it exists and its task allows editing. */
  private async find(userId: string, commentId: string) {
    const comment = await this.prisma.comment.findUnique({
      where: { id: commentId },
      select: {
        id: true,
        taskId: true,
        authorId: true,
        mentions: { select: { userId: true, name: true } },
      },
    });
    if (!comment) throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    const access = await this.tasks.requireAccess(userId, comment.taskId, "EDIT", NOT_FOUND);
    return { comment, ...access };
  }

  /**
   * The people a comment names. A mention only counts while "@Name" stands in the text.
   *
   * Somebody who is newly mentioned must have access to the project and is found under their
   * name of today. Somebody the comment mentioned before stays mentioned under the name written
   * back then, also after they were renamed or lost access: editing a typo must not change
   * who a comment was addressed to.
   */
  private async mentions(
    taskId: string,
    input: CommentRequest,
    before: readonly { userId: string; name: string }[] = [],
  ): Promise<{ userId: string; name: string }[]> {
    const wanted = [...new Set(input.mentionIds ?? [])];
    if (wanted.length === 0) return [];
    const written = new Map(before.map((mention) => [mention.userId, mention.name]));
    const kept = (userId: string) => {
      const name = written.get(userId);
      return name !== undefined && input.body.includes(`@${name}`) ? name : undefined;
    };
    const fresh = wanted.filter((userId) => kept(userId) === undefined);
    const people =
      fresh.length === 0
        ? new Map<string, string>()
        : new Map(
            // Anybody with access to one of the task's projects (A17).
            (await this.projects.peopleOfTask(taskId)).map((person) => [person.id, person.name]),
          );
    if (fresh.some((userId) => !people.has(userId) && !written.has(userId))) {
      throw new ApiError(
        400,
        "MENTION_WITHOUT_ACCESS",
        "Only people with access to the project can be mentioned",
      );
    }
    return wanted
      .map((userId) => ({ userId, name: kept(userId) ?? people.get(userId) ?? "" }))
      .filter((mention) => mention.name !== "" && input.body.includes(`@${mention.name}`));
  }
}
