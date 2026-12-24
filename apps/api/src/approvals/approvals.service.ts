import type {
  ApprovalInfo,
  AskApprovalRequest,
  DecideApprovalRequest,
  ProjectRole,
  TaskEventKind,
  WaitingApproval,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { HistoryService } from "../tasks/history.service.js";
import { TasksService } from "../tasks/tasks.service.js";

/** One answer for "no such approval" and "one you may not know about". */
const NOT_FOUND = "Approval not found";
const PERSON = { select: { id: true, name: true, initials: true } } as const;
const forInfo = { askedBy: PERSON, decider: PERSON } satisfies Prisma.ApprovalInclude;
type ApprovalForInfo = Prisma.ApprovalGetPayload<{ include: typeof forInfo }>;

function toInfo(approval: ApprovalForInfo, userId: string, role: ProjectRole): ApprovalInfo {
  const open = approval.state === "PENDING";
  return {
    id: approval.id,
    state: approval.state,
    askedBy: approval.askedBy,
    decider: approval.decider,
    question: approval.question,
    askedAt: approval.createdAt.toISOString(),
    closedAt: approval.closedAt?.toISOString() ?? null,
    remark: approval.remark,
    canDecide: open && approval.deciderId === userId,
    canWithdraw: open && role !== "READ",
  };
}

/**
 * Approvals (D13, spec 4.24). Who may edit a task asks one other person who can read it;
 * only that person decides, once and for all, and reading is enough for that. The answer of
 * every change is the whole list of the task.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly notifications: NotificationsService,
    private readonly live: LiveEventsService,
    private readonly history: HistoryService,
  ) {}

  /** The approvals of a task, newest first. */
  async list(userId: string, taskId: string): Promise<ApprovalInfo[]> {
    const { role } = await this.tasks.requireAccess(userId, taskId, "READ");
    const approvals = await this.prisma.approval.findMany({
      where: { taskId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: forInfo,
    });
    return approvals.map((approval) => toInfo(approval, userId, role));
  }

  /** What waits for the user's word, the oldest first; only tasks they can still read. */
  async waiting(userId: string): Promise<WaitingApproval[]> {
    const approvals = await this.prisma.approval.findMany({
      where: {
        deciderId: userId,
        state: "PENDING",
        task: { deletedAt: null, archivedAt: null, ...this.projects.taskActiveWhere(userId) },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { askedBy: PERSON, task: { select: { title: true } } },
    });
    return approvals.map((approval) => ({
      id: approval.id,
      taskId: approval.taskId,
      title: approval.task.title,
      askedBy: approval.askedBy,
      question: approval.question,
      askedAt: approval.createdAt.toISOString(),
    }));
  }

  async ask(userId: string, taskId: string, input: AskApprovalRequest): Promise<ApprovalInfo[]> {
    const { projectId } = await this.tasks.requireAccess(userId, taskId, "EDIT");
    const people = await this.projects.peopleOfTask(taskId);
    if (input.deciderId === userId || !people.some((person) => person.id === input.deciderId)) {
      throw new ApiError(400, "APPROVAL_PERSON", "This person cannot decide about the task");
    }
    const told = await this.prisma
      .$transaction(async (tx) => {
        await tx.approval.create({
          data: {
            taskId,
            askedById: userId,
            deciderId: input.deciderId,
            question: input.question,
          },
        });
        return this.note(tx, { taskId, projectId, actorId: userId, kind: "APPROVAL_ASKED" }, [
          input.deciderId,
        ]);
      })
      .catch((error: unknown) => {
        // The database allows one open request per task: somebody was a moment faster.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw new ApiError(409, "APPROVAL_OPEN", "The task waits for a decision already");
        }
        throw error;
      });
    this.tell(projectId, taskId, [...told, input.deciderId]);
    return this.list(userId, taskId);
  }

  /** The word of the person who was asked. Nobody changes it afterwards. */
  async decide(
    userId: string,
    approvalId: string,
    { decision, remark }: DecideApprovalRequest,
  ): Promise<ApprovalInfo[]> {
    const { approval, projectId } = await this.find(userId, approvalId, "READ");
    if (approval.deciderId !== userId) {
      throw new ApiError(403, "FORBIDDEN", "Only the person who was asked decides");
    }
    await this.requireActive(userId, approval.taskId);
    const told = await this.prisma.$transaction(async (tx) => {
      await this.close(tx, approvalId, { state: decision, remark });
      return this.note(
        tx,
        {
          taskId: approval.taskId,
          projectId,
          actorId: userId,
          kind: decision === "GRANTED" ? "APPROVAL_GRANTED" : "APPROVAL_REFUSED",
        },
        [approval.askedById],
      );
    });
    this.tell(projectId, approval.taskId, [...told, userId]);
    return this.list(userId, approval.taskId);
  }

  /** Takes an open request back; anybody who may edit the task can. */
  async withdraw(userId: string, approvalId: string): Promise<ApprovalInfo[]> {
    const { approval, projectId } = await this.find(userId, approvalId, "EDIT");
    await this.prisma.$transaction(async (tx) => {
      await this.close(tx, approvalId, { state: "WITHDRAWN" });
      await this.history.record(tx, [
        { taskId: approval.taskId, projectId, actorId: userId, kind: "APPROVAL_WITHDRAWN" },
      ]);
    });
    this.tell(projectId, approval.taskId, approval.deciderId ? [approval.deciderId] : []);
    return this.list(userId, approval.taskId);
  }

  private async find(userId: string, approvalId: string, minimum: ProjectRole) {
    const approval = await this.prisma.approval.findUnique({ where: { id: approvalId } });
    if (!approval) throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    const { projectId } = await this.tasks.requireAccess(
      userId,
      approval.taskId,
      minimum,
      NOT_FOUND,
    );
    return { approval, projectId };
  }

  /** Reading is enough to decide, but nothing changes in an archived project (C5). */
  private async requireActive(userId: string, taskId: string): Promise<void> {
    const active = await this.prisma.task.count({
      where: { id: taskId, ...this.projects.taskActiveWhere(userId) },
    });
    if (active === 0) {
      throw new ApiError(409, "PROJECT_ARCHIVED", "The project is archived; restore it first");
    }
  }

  /** Closes an open request, once: with two at the same moment the first one counts. */
  private async close(
    tx: Prisma.TransactionClient,
    id: string,
    data: { state: "GRANTED" | "REFUSED" | "WITHDRAWN"; remark?: string },
  ): Promise<void> {
    const closed = await tx.approval.updateMany({
      where: { id, state: "PENDING" },
      data: { ...data, closedAt: new Date() },
    });
    if (closed.count === 0) {
      throw new ApiError(409, "APPROVAL_CLOSED", "The request is decided or withdrawn already");
    }
  }

  /** The entry in the history (A12), which never says the texts, and the notification. */
  private async note(
    tx: Prisma.TransactionClient,
    event: {
      taskId: string;
      projectId: string;
      actorId: string;
      kind: Extract<TaskEventKind, `APPROVAL_${"ASKED" | "GRANTED" | "REFUSED"}`>;
    },
    recipients: (string | null)[],
  ): Promise<string[]> {
    await this.history.record(tx, [event]);
    const { title } = await tx.task.findUniqueOrThrow({
      where: { id: event.taskId },
      select: { title: true },
    });
    return this.notifications.notify(tx, {
      type: event.kind,
      recipients,
      actorId: event.actorId,
      taskId: event.taskId,
      title,
    });
  }

  /** The boards, the bells, and "Mein Tag" of the person who decides. */
  private tell(projectId: string, taskId: string, people: readonly string[]): void {
    this.live.project(projectId, [taskId]);
    this.live.notifications([...new Set(people)]);
  }
}
