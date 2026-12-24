import {
  type ApprovalSign,
  addDays,
  type ArchiveDoneResult,
  type AttachmentInfo,
  type BoardInfo,
  type CreatedFromDrafts,
  type CreateTaskRequest,
  type ApplyExtendRequest,
  type CreateTasksFromDraftsRequest,
  type CustomerInfo,
  dateInZone,
  daysBetween,
  fieldValueFor,
  DESCRIPTION_MAX,
  type DueInput,
  type FormRequest,
  isInlineImage,
  nextOccurrence,
  progressOf,
  hasProjectRole,
  type PlacementInfo,
  type ProjectRole,
  type RecurrenceRule,
  recurrenceRuleSchema,
  relativeReminderInstant,
  type ShareTaskRequest,
  shareTaskBody,
  type TaskDetails,
  type TaskSummary,
  timeInZone,
  type UndoDoneRequest,
  type UpdateTaskRequest,
  WATCHERS_MAX,
  type WatchInfo,
  zonedTimeToInstant,
  type UserSummary,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { languageOfUser } from "../common/user-language.js";
import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { type Customer, Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { queueTeamsReport } from "../channels/teams-outbox.js";
import { lockBoards } from "../projects/board-lock.js";
import {
  carriedValues,
  columnsOf,
  forFieldValues,
  optionsOf,
  valuesOf,
} from "../fields/field-values.js";
import { changesOf } from "./history.js";
import { type EventVia, HistoryService } from "./history.service.js";
import { dependenciesAmong } from "./dependencies.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { taskVisibleWhere } from "../projects/project-access.js";
import { ProjectsService } from "../projects/projects.service.js";
import { moveRelativeReminders, statusFor } from "../reminders/reminder-times.js";

const userSummary = { select: { id: true, name: true, initials: true } } as const;

/** What lists and cards need. */
export const forSummary = {
  assignees: { select: { user: userSummary }, orderBy: { user: { name: "asc" } } },
  labels: {
    select: { label: { select: { id: true, name: true, color: true } } },
    orderBy: { label: { name: "asc" } },
  },
  subtasks: {
    select: { id: true, title: true, done: true, position: true, minutes: true },
    orderBy: [{ position: "asc" }, { id: "asc" }],
  },
  _count: { select: { attachments: true, comments: true } },
  // The cover of the card (C15); the task view loads all attachments in place of this.
  attachments: { where: { isCover: true }, select: { id: true, isCover: true }, take: 1 },
  // How the newest approval stands (D13); one that was withdrawn does not count.
  approvals: {
    where: { state: { not: "WITHDRAWN" } },
    select: { state: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 1,
  },
  customer: true,
  project: { select: { customer: true } },
  // The values of own fields (A15).
  fieldValues: forFieldValues,
} satisfies Prisma.TaskInclude;
export type TaskForSummary = Prisma.TaskGetPayload<{ include: typeof forSummary }>;

/** What the task view needs on top. */
const forDetails = {
  ...forSummary,
  attachments: {
    include: { creator: userSummary },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
  creator: userSummary,
  customer: true,
  project: { select: { name: true, customer: true, archivedAt: true } },
  nextTask: { select: { id: true, dueDate: true, deletedAt: true, projectId: true } },
  // Who watches the task (D7).
  watchers: { select: { user: userSummary }, orderBy: { user: { name: "asc" } } },
} satisfies Prisma.TaskInclude;
export type TaskForDetails = Prisma.TaskGetPayload<{ include: typeof forDetails }>;

const SUBTASK_NOT_FOUND = "Checklist item not found";

/**
 * Thrown inside an update when the board changed between reading the task and taking the lock
 * of the board: the update starts over from what is there now.
 */
export class BoardChanged extends Error {}

/** How long after a check-off it can be taken back (V52). The notice is gone long before. */
const UNDO_WITHIN = 60 * 60 * 1000;
/** Database rule: a task in the archive is done (see the migration of the same name). */
const ARCHIVED_ONLY_DONE = "tasks_archived_only_done";
/** Database rule: a milestone has no start (C14). */
const MILESTONE_NO_START = "tasks_milestone_no_start";

const dayOf = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
/** A day ("YYYY-MM-DD") as the database stores it in a DATE column. */
const dayColumn = (day: string) => new Date(`${day}T00:00:00.000Z`);

const isDuplicate = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/** A milestone (C14) is a point in time: it has no start. */
const milestoneHasNoStart = () =>
  new ApiError(400, "MILESTONE_HAS_NO_START", "A milestone has no start");

/** The start of a task (A3) lies never after the day of its due date. */
function checkStart(start: string | null, dueDate: string | null): void {
  if (start !== null && dueDate !== null && start > dueDate) {
    throw new ApiError(400, "START_AFTER_DUE", "The start lies after the due date");
  }
}

/** The repetition stored on a task. A value that is no valid rule counts as no repetition. */
function readRecurrence(value: Prisma.JsonValue | null): RecurrenceRule | null {
  if (value === null) return null;
  const parsed = recurrenceRuleSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function toCustomerInfo(customer: Customer): CustomerInfo {
  return { id: customer.id, name: customer.name, code: customer.code, status: customer.status };
}

export function toSummary(task: TaskForSummary): TaskSummary {
  return {
    id: task.id,
    projectId: task.projectId,
    columnId: task.columnId,
    title: task.title,
    done: task.done,
    position: task.position,
    dueDate: task.dueDate?.toISOString().slice(0, 10) ?? null,
    dueAt: task.dueAt?.toISOString() ?? null,
    startDate: dayOf(task.startDate),
    deadline: dayOf(task.deadline),
    milestone: task.milestone,
    priority: task.priority,
    starred: task.starred,
    assignees: task.assignees.map((assignee) => assignee.user),
    labels: task.labels.map((entry) => entry.label),
    subtaskCount: task.subtasks.length,
    subtaskDoneCount: task.subtasks.filter((subtask) => subtask.done).length,
    progress: progressOf({
      done: task.done,
      progress: task.progress,
      subtaskCount: task.subtasks.length,
      subtaskDoneCount: task.subtasks.filter((subtask) => subtask.done).length,
    }),
    progressSet: task.progress !== null,
    estimateMinutes: task.estimateMinutes,
    loggedMinutes: task.loggedMinutes,
    fields: valuesOf(task.fieldValues),
    attachmentCount: task._count.attachments,
    // Either form of `attachments`: the cover alone (forSummary) or all of them (forDetails).
    cover: coverOf(task.attachments),
    commentCount: task._count.comments,
    approval: signOf(task.approvals),
    archivedAt: task.archivedAt?.toISOString() ?? null,
    recurring: readRecurrence(task.recurrence) !== null,
    customer: effectiveCustomer(task),
  };
}

/** The state of the newest approval (D13), or null. */
function signOf(approvals: TaskForSummary["approvals"]): ApprovalSign | null {
  const state = approvals[0]?.state;
  return state === undefined || state === "WITHDRAWN" ? null : state;
}

/** The attachment that is the cover of the card (C15), or null. */
function coverOf(attachments: readonly { id: string; isCover: boolean }[]): { id: string } | null {
  const cover = attachments.find((attachment) => attachment.isCover);
  return cover ? { id: cover.id } : null;
}

/** The task's own customer wins; without one the customer of the project applies (C16). */
function effectiveCustomer(task: TaskForSummary): CustomerInfo | null {
  const customer = task.customer ?? task.project.customer;
  return customer ? toCustomerInfo(customer) : null;
}

function toAttachmentInfo(attachment: TaskForDetails["attachments"][number]): AttachmentInfo {
  return {
    id: attachment.id,
    kind: attachment.kind,
    name: attachment.name,
    url: attachment.url,
    contentType: attachment.contentType,
    size: attachment.size,
    image: attachment.kind === "FILE" && isInlineImage(attachment.contentType),
    creator: attachment.creator,
    createdAt: attachment.createdAt.toISOString(),
    cover: attachment.isCover,
  };
}

/**
 * @param seesNext whether the user can see the successor of a repeating task; it may have been
 *   moved to a project the user has no role in (B3)
 */
function toDetails(
  task: TaskForDetails,
  role: ProjectRole,
  seesNext: boolean,
  userId: string,
): TaskDetails {
  return {
    ...toSummary(task),
    description: task.description,
    doneAt: task.doneAt?.toISOString() ?? null,
    creator: task.creator,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    subtasks: task.subtasks,
    attachments: task.attachments.map(toAttachmentInfo),
    recurrence: readRecurrence(task.recurrence),
    // A successor in the trash, or in a project without access, is not shown: it does not
    // exist for the user.
    nextTask:
      task.nextTask?.deletedAt === null && seesNext
        ? { id: task.nextTask.id, dueDate: dayOf(task.nextTask.dueDate) }
        : null,
    customerInherited: task.customer === null,
    projectArchived: task.project.archivedAt !== null,
    projectName: task.project.name,
    role,
    watching: task.watchers.some((watcher) => watcher.user.id === userId),
    watchers: task.watchers.map((watcher) => watcher.user),
  };
}

/** Who is acting: the id for the rights, the time zone for times of day the user types in. */
export interface Actor {
  readonly id: string;
  readonly timezone: string;
}

/** A change of a task that is saved, and what tells the others once it has committed. */
export interface Applied {
  readonly updated: TaskForDetails;
  readonly role: ProjectRole;
  readonly after: () => Promise<void>;
}

/** What a new task may bring along beyond the request: from a task template (E1). */
export interface TaskExtras {
  readonly labelIds?: readonly string[];
  readonly subtasks?: readonly { readonly title: string; readonly minutes: number | null }[];
}

/**
 * Database columns for a due date (spec 4.2). Without a time only the calendar day is
 * stored; with a time also the instant, read in the acting user's time zone.
 */
function dueColumns(
  due: DueInput | null,
  timeZone: string,
): { dueDate: Date | null; dueAt: Date | null } {
  if (!due) return { dueDate: null, dueAt: null };
  return {
    dueDate: new Date(`${due.date}T00:00:00.000Z`),
    dueAt: due.time ? zonedTimeToInstant(due.date, due.time, timeZone) : null,
  };
}

/**
 * Tasks (A1, A2, A6, A7). A task inherits the rights of its project (spec 4.1): reading
 * needs any role in the project, changing needs "Bearbeiten". Without a role the task does not
 * exist for the user.
 */
@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly notifications: NotificationsService,
    private readonly live: LiveEventsService,
    private readonly history: HistoryService,
  ) {}

  /**
   * Columns and tasks of a project in display order. Tasks in the trash and in the archive
   * are left out.
   */
  async board(userId: string, projectId: string): Promise<BoardInfo> {
    await this.projects.requireRole(userId, projectId, "READ");
    const [columns, own, placed] = await Promise.all([
      this.prisma.column.findMany({
        where: { projectId },
        orderBy: { position: "asc" },
        select: { id: true, name: true, position: true, isDone: true, wipLimit: true },
      }),
      this.prisma.task.findMany({
        where: { projectId, deletedAt: null, archivedAt: null },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        include: forSummary,
      }),
      // Tasks of other projects that stand here too (A17), in their column and place here.
      this.prisma.taskPlacement.findMany({
        where: {
          projectId,
          // Only tasks the reader sees: through their own project or an active further one,
          // which an archived board of a further project is not (A17).
          task: {
            deletedAt: null,
            archivedAt: null,
            project: { deletedAt: null },
            ...taskVisibleWhere(userId),
          },
        },
        select: { columnId: true, position: true, task: { include: forSummary } },
      }),
    ]);
    const tasks = [
      ...own.map(toSummary),
      ...placed.map((entry) => ({
        ...toSummary(entry.task),
        columnId: entry.columnId,
        position: entry.position,
      })),
    ].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
    return {
      columns: columns.map(({ isDone, wipLimit, ...column }) => ({
        ...column,
        done: isDone,
        limit: wipLimit,
      })),
      tasks: await this.withAlsoIn(userId, tasks, projectId),
      // Predecessors among the tasks shown (A14), for the timeline (C12).
      dependencies: await dependenciesAmong(
        this.prisma,
        tasks.map((task) => task.id),
      ),
    };
  }

  /** The archive of a project (A13): done tasks that were put aside, newest first. */
  async archive(userId: string, projectId: string): Promise<TaskSummary[]> {
    await this.projects.requireRole(userId, projectId, "READ");
    const tasks = await this.prisma.task.findMany({
      where: { projectId, deletedAt: null, archivedAt: { not: null } },
      orderBy: [{ archivedAt: "desc" }, { id: "asc" }],
      include: forSummary,
    });
    // Values of fields only of projects the user sees (A17).
    return this.projects.visibleFields(userId, tasks.map(toSummary));
  }

  /** Puts every done task of a project into the archive and tells how many there were. */
  async archiveDone(userId: string, projectId: string): Promise<ArchiveDoneResult> {
    await this.projects.requireRole(userId, projectId, "EDIT");
    const count = await this.prisma.$transaction(async (tx) => {
      const where = { projectId, deletedAt: null, archivedAt: null, done: true };
      const tasks = await tx.task.findMany({ where, select: { id: true } });
      const { count: archived } = await tx.task.updateMany({
        where: { ...where, id: { in: tasks.map((task) => task.id) } },
        data: { archivedAt: new Date() },
      });
      await this.history.recordAll(
        tx,
        tasks.map((task) => ({ taskId: task.id, projectId, actorId: userId, kind: "ARCHIVED" })),
      );
      return archived;
    });
    if (count > 0) this.live.project(projectId);
    return { count };
  }

  /**
   * Quick capture from a phone (H3, spec 4.18): one task in the actor's own inbox, made
   * from what was shared. The inbox is created when there is none yet. With `parse`, day, time
   * and priority are read on the actor's clocks; never a project or a person.
   */
  async createFromShare(actor: Actor, request: ShareTaskRequest): Promise<TaskDetails> {
    const inbox = await this.projects.inbox(actor.id);
    const now = new Date();
    const body = shareTaskBody(request, {
      today: dateInZone(now, actor.timezone),
      now: timeInZone(now, actor.timezone),
      language: await languageOfUser(this.prisma, actor.id),
    });
    return this.create(actor, inbox.id, { ...body, description: body.description ?? "" });
  }

  /**
   * A task from a mail (F6, spec 4.21): in the sender's own inbox, with the sender as
   * the actor and "per E-Mail" in its history. Subject and text are plain text: nothing in
   * them is read as a day, a priority, a project or a person.
   */
  async createFromMail(
    actor: Actor,
    input: { readonly title: string; readonly description: string },
  ): Promise<{ readonly id: string; readonly projectId: string }> {
    const inbox = await this.projects.inbox(actor.id);
    const { task, notified } = await this.prisma.$transaction((tx) =>
      this.insert(
        tx,
        actor,
        inbox.id,
        { title: input.title, description: input.description },
        {},
        { assigneeIds: undefined, via: { kind: "EMAIL", name: "", projectId: inbox.id } },
      ),
    );
    this.live.project(inbox.id, [task.id]);
    this.live.notifications(notified);
    return { id: task.id, projectId: inbox.id };
  }

  /**
   * Adds a task at the end of a column. Without a column it goes into the first one that is
   * not the done column: a new task is open. A task created in the done column is done
   * (C11, spec 4.4).
   */
  async create(
    actor: Actor,
    projectId: string,
    input: CreateTaskRequest,
    /** Labels and checklist of a task template (E1), created with the task. */
    extras: TaskExtras = {},
  ): Promise<TaskDetails> {
    const already = await this.madeBefore(actor, input.clientKey);
    if (already) return already;
    const role = await this.projects.requireRole(actor.id, projectId, "EDIT");
    checkStart(input.start ?? null, input.due?.date ?? null);
    if (input.milestone && input.start) throw milestoneHasNoStart();
    const columns = await this.prisma.column.findMany({
      where: { projectId },
      orderBy: [{ position: "asc" }, { id: "asc" }],
      select: { id: true, isDone: true },
    });
    if (input.columnId ? !columns.some((entry) => entry.id === input.columnId) : !columns[0]) {
      throw new ApiError(400, "UNKNOWN_COLUMN", "The column does not belong to this project");
    }
    const assigneeIds = await this.checkAssignees([projectId], input.assigneeIds);
    let made;
    try {
      made = await this.prisma.$transaction((tx) =>
        this.insert(tx, actor, projectId, input, extras, { assigneeIds }),
      );
    } catch (error) {
      // The same request twice at the same moment: the database lets one of them through.
      const twin = isDuplicate(error) ? await this.madeBefore(actor, input.clientKey) : null;
      if (twin) return twin;
      throw error;
    }
    const { task, notified } = made;
    this.live.project(projectId, [task.id]);
    this.live.notifications(notified);
    return this.details(actor.id, task, role);
  }

  /**
   * The task the actor has made with this key before (H2), wherever it stands by now. One
   * they cannot read any more, or that lies in the trash, was made all the same: the device
   * is told so and sends it no more.
   */
  private async madeBefore(actor: Actor, clientKey?: string): Promise<TaskDetails | null> {
    if (clientKey === undefined) return null;
    const made = await this.prisma.task.findUnique({
      where: { creatorId_clientKey: { creatorId: actor.id, clientKey } },
      select: { id: true },
    });
    if (!made) return null;
    try {
      return await this.get(actor.id, made.id);
    } catch (error) {
      if (error instanceof ApiError && error.getStatus() === 404) {
        throw new ApiError(409, "ALREADY_CREATED", "This task was created before");
      }
      throw error;
    }
  }

  /**
   * Writes a new task at the end of its column, with its history, the bells of the people
   * made responsible and the report to Teams; the rights are checked by the caller. Without a
   * column it goes into the first one that is not the done column.
   */
  private async insert(
    tx: Prisma.TransactionClient,
    actor: Actor,
    projectId: string,
    input: CreateTaskRequest,
    extras: TaskExtras,
    options: {
      readonly assigneeIds: string[] | undefined;
      readonly via?: EventVia;
      /** A column that is gone or the done column gives way to the first open one (E5). */
      readonly columnFallback?: boolean;
    },
  ): Promise<{ task: TaskForDetails; notified: string[] }> {
    const { assigneeIds } = options;
    // The end of the column is a place on the board: worked out under its lock. The columns
    // are looked at again there, because one may have been deleted or marked as the done
    // column meanwhile. Without a wish the task goes to the first column that is not the
    // done column.
    await lockBoards(tx, [projectId]);
    const current = await tx.column.findMany({
      where: { projectId },
      orderBy: [{ position: "asc" }, { id: "asc" }],
      select: { id: true, isDone: true },
    });
    const firstOpen = current.find((entry) => !entry.isDone) ?? current[0];
    const wished = input.columnId
      ? current.find((entry) => entry.id === input.columnId)
      : firstOpen;
    // Through the form (E5) a column that is gone or became the done column gives way.
    const still = options.columnFallback && (!wished || wished.isDone) ? firstOpen : wished;
    if (!still) {
      throw new ApiError(400, "UNKNOWN_COLUMN", "The column does not belong to this project");
    }
    const position = await endOfColumn(tx, still.id, !still.isDone);
    const created = await tx.task.create({
      data: {
        projectId,
        columnId: still.id,
        title: input.title,
        description: input.description,
        position,
        creatorId: actor.id,
        ...(input.clientKey ? { clientKey: input.clientKey } : {}),
        ...(still.isDone ? { done: true, doneAt: new Date() } : {}),
        ...dueColumns(input.due ?? null, actor.timezone),
        ...(input.start ? { startDate: dayColumn(input.start) } : {}),
        ...(input.deadline ? { deadline: dayColumn(input.deadline) } : {}),
        ...(input.milestone ? { milestone: true } : {}),
        ...(input.priority ? { priority: input.priority } : {}),
        ...(input.estimateMinutes ? { estimateMinutes: input.estimateMinutes } : {}),
        ...(input.starred === undefined ? {} : { starred: input.starred }),
        ...(assigneeIds
          ? { assignees: { create: assigneeIds.map((userId) => ({ userId })) } }
          : {}),
        ...(extras.labelIds?.length
          ? { labels: { create: extras.labelIds.map((labelId) => ({ labelId })) } }
          : {}),
        ...(extras.subtasks?.length
          ? {
              subtasks: {
                create: extras.subtasks.map((item, position) => ({
                  title: item.title,
                  minutes: item.minutes,
                  position,
                })),
              },
            }
          : {}),
      },
      include: forDetails,
    });
    await this.history.record(tx, [
      { taskId: created.id, projectId, actorId: actor.id, kind: "CREATED", via: options.via },
    ]);
    // Who is made responsible is told so (spec 7).
    const told = await this.notifications.notify(tx, {
      type: "ASSIGNED",
      recipients: assigneeIds ?? [],
      actorId: actor.id,
      taskId: created.id,
      title: created.title,
    });
    // The Teams channel of the project reports the new task (D10). The next task of a
    // series, a copy and a task back from the trash come by other ways: not reported.
    await queueTeamsReport(tx, {
      projectId,
      taskId: created.id,
      type: "TASK_CREATED",
      actorId: actor.id,
    });
    return { task: created, notified: told };
  }

  /**
   * A request through the form of a project (E5), in the transaction of FormsService, which
   * has checked the form: who fills it in needs no role in the project and is the creator.
   * The task gets the column, labels and person of the form. `after` tells the board and the
   * bells once the transaction has committed.
   */
  async insertFromForm(
    tx: Prisma.TransactionClient,
    actor: Actor,
    projectId: string,
    request: FormRequest,
    form: {
      readonly columnId: string | null;
      readonly labelIds: readonly string[];
      readonly assigneeId: string | null;
      readonly via: EventVia;
    },
  ): Promise<{ id: string; title: string; createdAt: Date; after: () => void }> {
    const { task, notified } = await this.insert(
      tx,
      actor,
      projectId,
      {
        title: request.title,
        description: request.description ?? "",
        ...(form.columnId ? { columnId: form.columnId } : {}),
        ...(request.due ? { due: { date: request.due, time: null } } : {}),
      },
      { labelIds: [...form.labelIds] },
      {
        assigneeIds: form.assigneeId ? [form.assigneeId] : undefined,
        via: form.via,
        columnFallback: true,
      },
    );
    return {
      id: task.id,
      title: task.title,
      createdAt: task.createdAt,
      after: () => {
        this.live.project(projectId, [task.id]);
        this.live.notifications(notified);
      },
    };
  }

  /** People with access to any project of the task (A17); needs any role at the task. */
  async people(userId: string, taskId: string): Promise<UserSummary[]> {
    await this.load(userId, taskId, "READ");
    return this.projects.peopleOfTask(taskId);
  }

  async get(userId: string, taskId: string): Promise<TaskDetails> {
    const { task, role } = await this.load(userId, taskId, "READ");
    return this.details(userId, task, role);
  }

  /**
   * A task as one user sees it. Tasks inherit the rights of their project (spec 4.1),
   * and the successor of a repeating task can live in another project than the task itself:
   * it is named only to somebody who sees it.
   */
  private async details(
    userId: string,
    task: TaskForDetails,
    role: ProjectRole,
  ): Promise<TaskDetails> {
    const next = task.nextTask;
    // Through its own project or a further one (A17): the same project as this task's is no
    // proof, the user may see this one only through a further project.
    const seesNext =
      !next ||
      (await this.prisma.task.count({ where: { id: next.id, ...taskVisibleWhere(userId) } })) > 0;
    // As this user sees it (A17): fields of their projects only; without a role in its own
    // project, the task stands for them in the first further project they see, with its
    // column, place and customer there, and its own project is never named.
    const [seen] = await this.projects.seenBy(userId, [toDetails(task, role, seesNext, userId)]);
    if (!seen) throw new ApiError(404, "NOT_FOUND", "Task not found");
    if (seen.projectId !== task.projectId) {
      const shown = await this.prisma.project.findUniqueOrThrow({
        where: { id: seen.projectId },
        select: { name: true },
      });
      return {
        ...seen,
        projectName: shown.name,
        projectArchived: false,
        customerInherited: task.customer === null,
        homeRole: null,
      };
    }
    const homeRole = await this.projects.roleOf(userId, task.projectId);
    return homeRole === role ? seen : { ...seen, homeRole };
  }

  /** The further projects of these tasks (A17) that the user sees. */
  alsoIn(userId: string, taskIds: readonly string[]): Promise<Map<string, PlacementInfo[]>> {
    return this.projects.furtherProjects(userId, taskIds);
  }

  /**
   * Summaries with the further projects the user sees (A17). A task whose own project the user
   * does not see stands for them in a further project instead: the one given as `here`, else
   * the first. Its own project is never named to them.
   */
  async withAlsoIn<T extends TaskSummary>(
    userId: string,
    tasks: readonly T[],
    here?: string,
  ): Promise<T[]> {
    return this.projects.seenBy(userId, tasks, here === undefined ? {} : { here });
  }

  /**
   * Changes the given fields. Checking a task off records when. Responsible people must have
   * access to the project; a customer must be active to be chosen.
   */
  async update(actor: Actor, taskId: string, changes: UpdateTaskRequest): Promise<TaskDetails> {
    try {
      return await this.updateOnce(actor, taskId, changes);
    } catch (error) {
      if (!(error instanceof BoardChanged)) throw error;
    }
    // Somebody changed the board between reading and locking: once more, from what is there.
    try {
      return await this.updateOnce(actor, taskId, changes);
    } catch (error) {
      if (!(error instanceof BoardChanged)) throw error;
      throw new ApiError(409, "TASK_MOVED", "The board keeps changing; try again");
    }
  }

  private async updateOnce(
    actor: Actor,
    taskId: string,
    changes: UpdateTaskRequest,
  ): Promise<TaskDetails> {
    const { updated, role, after } = await this.applyUpdate(actor, taskId, changes);
    await after();
    return this.details(actor.id, updated, role);
  }

  /**
   * The change of one task, without telling anybody yet. Runs in its own transaction, or in
   * the one given (a change of many tasks at once, G4): then all of them are saved or none.
   * `after` tells the boards and bells once the transaction has committed. Throws
   * BoardChanged when the board moved between reading and locking.
   */
  async applyUpdate(
    actor: Actor,
    taskId: string,
    changes: UpdateTaskRequest,
    within?: Prisma.TransactionClient,
    /** The change of many tasks at once this one belongs to (G4), for the history. */
    batchId?: string,
    /** The button, rule or form that makes the change (E3, E4, E5), for the history. */
    via?: EventVia,
  ): Promise<Applied> {
    // In a transaction that changed the task already (a button, a way back), read what it
    // wrote: the state before this step is the one in that transaction.
    const db = within ?? this.prisma;
    const loaded = await this.load(actor.id, taskId, "EDIT", undefined, db);
    const { task } = loaded;
    // Moving and the archive belong to the task's own project (A17). Somebody who does not
    // see that project gets the same answer for any project named, its own one too.
    const seesHome = loaded.homeGranted !== null;
    if (
      (changes.projectId !== undefined && (changes.projectId !== task.projectId || !seesHome)) ||
      changes.archived !== undefined
    ) {
      this.requireHome(loaded);
    }
    // A card moved on the board of a further project the user sees (A17): its place there
    // changes.
    const placement =
      changes.columnId === undefined || changes.columnId === task.columnId
        ? null
        : await db.taskPlacement.findFirst({
            where: {
              taskId,
              project: {
                ...this.projects.activeWhere(actor.id),
                columns: { some: { id: changes.columnId } },
              },
            },
            select: { projectId: true, columnId: true },
          });
    if (placement && changes.columnId !== undefined) {
      return this.applyPlacedMove(
        actor,
        loaded,
        { ...placement, to: changes.columnId },
        changes,
        within,
        batchId,
        via,
      );
    }
    // The board of its own project is not theirs who do not see that project: any other
    // column, or a place without a column, is refused alike.
    if (!seesHome && (changes.columnId !== undefined || changes.position !== undefined)) {
      throw new ApiError(400, "INVALID_INPUT", "The column is not one of the task's project");
    }
    const data: Prisma.TaskUncheckedUpdateInput = {};

    // The done column (C11, spec 4.4). A card put into it is checked off, a card
    // taken out of it is opened again: the column decides, and a request must not say the
    // opposite in the same breath.
    const board = await db.column.findMany({
      where: { projectId: task.projectId },
      orderBy: [{ position: "asc" }, { id: "asc" }],
      select: { id: true, isDone: true },
    });
    const doneColumn = board.find((column) => column.isDone)?.id ?? null;
    const toColumn =
      changes.columnId !== undefined && changes.columnId !== task.columnId
        ? changes.columnId
        : null;
    const byColumn =
      toColumn === null || doneColumn === null
        ? undefined
        : toColumn === doneColumn
          ? true
          : task.columnId === doneColumn
            ? false
            : undefined;
    // A request that names a column and says "done" must not say the opposite of what the
    // column means, also when the card lies in that column already: not "open" in the done
    // column, and no checking off into another column while there is a done column. A card
    // that is done already keeps its state between the other columns.
    const named = changes.columnId;
    const contradicts =
      doneColumn !== null &&
      named !== undefined &&
      ((named === doneColumn && changes.done === false) ||
        (named !== doneColumn && changes.done === true && !task.done));
    if (
      contradicts ||
      (byColumn !== undefined && changes.done !== undefined && changes.done !== byColumn)
    ) {
      throw new ApiError(
        400,
        "INVALID_INPUT",
        "The done column and the field done say opposite things",
      );
    }
    /** What this request makes of "done": said outright, or by the column the card goes to. */
    const doneAsked = byColumn ?? changes.done;
    // Opening an archived task again takes it out of the archive, which belongs to its own
    // project (A17).
    if (doneAsked === false && task.done && task.archivedAt !== null) this.requireHome(loaded);
    if (changes.title !== undefined) data.title = changes.title;
    if (changes.description !== undefined) data.description = changes.description;
    if (changes.due !== undefined) Object.assign(data, dueColumns(changes.due, actor.timezone));
    if (changes.priority !== undefined) data.priority = changes.priority;
    if (changes.starred !== undefined) data.starred = changes.starred;
    if (changes.progress !== undefined) data.progress = changes.progress;
    if (changes.estimateMinutes !== undefined) data.estimateMinutes = changes.estimateMinutes;
    /** Set when this request checks the task off (true) or opens it again (false). */
    const doneChange = doneAsked !== undefined && doneAsked !== task.done ? doneAsked : undefined;
    if (doneChange !== undefined) {
      data.done = doneChange;
      data.doneAt = doneChange ? new Date() : null;
    }
    // The archive holds done tasks only (A13). Reopening a task takes it out of the archive.
    const done = doneAsked ?? task.done;
    if (changes.archived === true && task.archivedAt === null) {
      if (!done) throw new ApiError(400, "TASK_NOT_DONE", "Only done tasks can be archived");
      data.archivedAt = new Date();
    }
    // Leaving the archive: on request, or because this request reopens the task. A request
    // about something else never touches the archive.
    if (changes.archived === false || doneAsked === false) data.archivedAt = null;

    // Repetition (A5): it needs a due date, and goes when the due date goes.
    const dueDate = changes.due === undefined ? dayOf(task.dueDate) : (changes.due?.date ?? null);
    // The start (A3): never after the day of the due date. Without a due date it stays. A
    // milestone (C14) is a point in time: marking it takes the start away, and it takes none.
    const milestone = changes.milestone ?? task.milestone;
    if (milestone && changes.start) throw milestoneHasNoStart();
    const start = milestone
      ? null
      : changes.start === undefined
        ? dayOf(task.startDate)
        : changes.start;
    // With a time, the day of the due date on the clocks of who changes the task, as the
    // date field showed it to them; a new due date is given in their zone anyway.
    const dueForStart =
      changes.due === undefined && task.dueAt ? dateInZone(task.dueAt, actor.timezone) : dueDate;
    checkStart(start, dueForStart);
    if (changes.milestone !== undefined) data.milestone = changes.milestone;
    if (changes.start !== undefined || (changes.milestone === true && task.startDate !== null)) {
      data.startDate = start === null ? null : dayColumn(start);
    }
    // The hard deadline (A20) stands beside the due date: neither limits the other.
    if (changes.deadline !== undefined) {
      data.deadline = changes.deadline === null ? null : dayColumn(changes.deadline);
    }
    let recurrence =
      changes.recurrence === undefined ? readRecurrence(task.recurrence) : changes.recurrence;
    if (changes.recurrence && dueDate === null) {
      throw new ApiError(400, "RECURRENCE_NEEDS_DUE", "A repeating task needs a due date");
    }
    if (dueDate === null) recurrence = null;
    if (changes.recurrence !== undefined || (recurrence === null && task.recurrence !== null)) {
      data.recurrence = recurrence ?? Prisma.DbNull;
      if (recurrence) data.seriesId = task.seriesId ?? task.id;
    }
    // Checking off a repeating task creates the next one at once (spec 4.2).
    const now = new Date();
    const checkedOff = doneAsked === true && !task.done;
    const nextDate =
      checkedOff && recurrence
        ? nextOccurrence(
            recurrence,
            recurrence.mode === "SCHEDULE" && dueDate ? dueDate : dateInZone(now, actor.timezone),
          )
        : null;
    if (changes.customerId !== undefined) {
      // An archived customer stays on the task but cannot be chosen anew (spec 4.5).
      if (changes.customerId && changes.customerId !== task.customerId) {
        await this.projects.requireActiveCustomer(changes.customerId);
      }
      data.customerId = changes.customerId;
    }
    // Moving to another project or list (B3): to the end of its first column. The task must
    // be editable there too. Responsible people stay only if they can see the new project.
    // Into a project of another owner only the owner of the source may move a task: over
    // there the other owner decides about it, up to deleting it for good.
    const moveTo =
      changes.projectId !== undefined && changes.projectId !== task.projectId
        ? changes.projectId
        : null;
    let keptAssignees: string[] | null = null;
    if (moveTo) {
      await this.projects.requireRole(actor.id, moveTo, "EDIT");
      const owners = await this.prisma.project.findMany({
        where: { id: { in: [task.projectId, moveTo] } },
        select: { ownerId: true },
      });
      if (
        loaded.homeRole !== "OWNER" &&
        new Set(owners.map((project) => project.ownerId)).size > 1
      ) {
        throw new ApiError(
          403,
          "FORBIDDEN",
          "Only the owner of a project can move its tasks to a project of somebody else",
        );
      }
      // Column and place over there are worked out in the transaction, under the lock.
      const there = new Set((await this.projects.peopleWithAccess(moveTo)).map((p) => p.id));
      keptAssignees = (changes.assigneeIds ?? task.assignees.map((a) => a.user.id)).filter((id) =>
        there.has(id),
      );
    }
    const assigneeIds =
      keptAssignees ??
      (await this.checkAssignees(
        [task.projectId, ...loaded.placedIn],
        changes.assigneeIds,
        task.assignees.map((assignee) => assignee.user.id),
      ));
    const labelIds = await this.checkLabels(changes.labelIds);
    // Own fields (A15): only of the task's project, each value of the kind of its field.
    if (changes.fields !== undefined && moveTo) {
      throw new ApiError(
        400,
        "INVALID_INPUT",
        "Move the task to the project first, then set fields",
      );
    }
    // Fields of its own project and of the further projects it stands in (A17), as far as the
    // user sees them: a field of another one is unknown to them.
    const fieldWrites =
      changes.fields === undefined
        ? null
        : await this.checkFields(
            await this.projectsSeen(actor.id, [task.projectId, ...loaded.placedIn]),
            changes.fields,
          );

    // Placing the card on the board (C1): in a column of the same project, at a place among
    // the tasks the board shows.
    const placing = changes.columnId !== undefined || changes.position !== undefined;
    if (placing && moveTo) {
      throw new ApiError(400, "INVALID_INPUT", "Move the task to the project first, then place it");
    }
    // Where the done state sends the card when the request names no column itself
    // (spec 4.4): checked off, to the top of the done column; reopened in the done
    // column, behind the open tasks of the first other column. Without a done column, as in a
    // list, it stays in its column: checked off, at the bottom; reopened, behind the open ones.
    let sendTo: { columnId: string; position: Place } | null = null;
    if (toColumn === null && !moveTo) {
      const reopened = doneAsked === false && task.done;
      if (checkedOff && doneColumn !== null && task.columnId !== doneColumn) {
        sendTo = { columnId: doneColumn, position: 0 };
      } else if (reopened && doneColumn !== null && task.columnId === doneColumn) {
        const other = board.find((column) => !column.isDone);
        if (other) sendTo = { columnId: other.id, position: "OPEN_END" };
      } else if (changes.position === undefined && doneColumn === null && checkedOff) {
        sendTo = { columnId: task.columnId, position: "BOTTOM" };
      } else if (changes.position === undefined && reopened) {
        sendTo = { columnId: task.columnId, position: "OPEN_END" };
      }
    }

    // The next task of a series is open: it stands where this one lay before it was checked
    // off, but never in the done column. If this one lay there, the next one goes to the
    // first other column; after a move to another project, to the first such column there.
    let nextColumn =
      task.columnId === doneColumn
        ? (board.find((column) => !column.isDone)?.id ?? task.columnId)
        : task.columnId;

    // For the live event after the commit (D6): who was told, and the next task of the series.
    const notified: string[] = [];
    const changed = [taskId];
    const updated = await this.inTransaction(within, async (tx) => {
      // Places on a board belong to everybody, and so do its columns. Whatever changes them
      // waits for the others (lockBoards) and then looks again at what was read before:
      // the task may have been moved to another project in the same moment, or its column
      // may be gone. A repeating task that is checked off adds a card as well, and so can
      // any change of "done", because of the done column.
      if (placing || moveTo || nextDate !== null || sendTo || doneAsked !== undefined) {
        await lockBoards(tx, [
          task.projectId,
          ...(moveTo ? [moveTo] : []),
          // "Done" moves the cards on the boards of the further projects too (A17).
          ...(doneAsked === undefined ? [] : loaded.placedIn),
        ]);
        const current = await tx.task.findFirst({
          where: { id: taskId, deletedAt: null },
          select: { projectId: true, columnId: true, done: true },
        });
        if (!current) throw new ApiError(404, "NOT_FOUND", "Task not found");
        if (current.projectId !== task.projectId) {
          throw new ApiError(
            409,
            "TASK_MOVED",
            "The task was moved to another project in the same moment",
          );
        }
        // What was decided above rests on the column of the task, on its done state and on
        // the done column as they were read before the lock. If any of them changed
        // meanwhile, start over: two people checking a task off at once tell the others
        // about it once.
        const doneNow = await tx.column.findFirst({
          where: { projectId: task.projectId, isDone: true },
          select: { id: true },
        });
        if (
          current.columnId !== task.columnId ||
          current.done !== task.done ||
          (doneNow?.id ?? null) !== doneColumn
        ) {
          throw new BoardChanged();
        }
        if (moveTo) {
          // Over there: a done task into the done column, an open one into the first
          // column that is not the done column; at the end of it.
          const there = await tx.column.findMany({
            where: { projectId: moveTo },
            orderBy: [{ position: "asc" }, { id: "asc" }],
            select: { id: true, isDone: true },
          });
          const column =
            (done ? there.find((entry) => entry.isDone) : there.find((entry) => !entry.isDone)) ??
            there[0];
          if (!column) throw new ApiError(404, "NOT_FOUND", "Project not found");
          nextColumn = (there.find((entry) => !entry.isDone) ?? column).id;
          data.projectId = moveTo;
          data.columnId = column.id;
          data.position = await endOfColumn(tx, column.id, !done);
          // A further project becomes the home project (A17): its placement there goes.
          await tx.taskPlacement.deleteMany({ where: { taskId, projectId: moveTo } });
        } else if (sendTo) {
          await this.placeOnBoard(tx, taskId, sendTo.columnId, sendTo.position);
        } else if (placing) {
          const columnId = changes.columnId ?? current.columnId;
          if (columnId !== current.columnId) {
            const column = await tx.column.findFirst({
              where: { id: columnId, projectId: task.projectId },
              select: { id: true },
            });
            if (!column) {
              throw new ApiError(
                400,
                "INVALID_INPUT",
                "The column is not one of the task's project",
              );
            }
          }
          await this.placeOnBoard(
            tx,
            taskId,
            columnId,
            changes.position ?? (done ? "BOTTOM" : "OPEN_END"),
          );
        }
      }
      if (doneChange !== undefined) await this.followDone(tx, taskId, doneChange);
      // Two requests can check the same task off at the same moment. The row decides which
      // one was first; only that one creates the next task of the series.
      const first =
        recurrence && nextDate !== null
          ? (
              await tx.task.updateMany({
                where: { id: taskId, done: false },
                data: { done: true },
              })
            ).count === 1
          : false;
      if (labelIds) {
        await tx.taskLabel.deleteMany({ where: { taskId, labelId: { notIn: labelIds } } });
        await tx.taskLabel.createMany({
          data: labelIds.map((labelId) => ({ taskId, labelId })),
          skipDuplicates: true,
        });
      }
      if (assigneeIds) {
        await tx.taskAssignee.deleteMany({ where: { taskId, userId: { notIn: assigneeIds } } });
        await tx.taskAssignee.createMany({
          data: assigneeIds.map((userId) => ({ taskId, userId })),
          skipDuplicates: true,
        });
      }
      if (fieldWrites) await writeFieldValues(tx, taskId, fieldWrites);
      if (moveTo) {
        // Values of the old project go along to fields of the same name and kind over there;
        // the rest stays behind. Values of further projects stay with them (A17), and so do
        // those the new project had while the task stood in it as a further one.
        const targets = await tx.projectField.findMany({ where: { projectId: moveTo } });
        const own = task.fieldValues.filter((row) => row.field.projectId === task.projectId);
        const kept = new Set(task.fieldValues.map((row) => row.fieldId));
        const carried = carriedValues(own, targets).filter((entry) => !kept.has(entry.fieldId));
        await tx.taskFieldValue.deleteMany({
          where: { taskId, field: { projectId: task.projectId } },
        });
        await tx.taskFieldValue.createMany({
          data: carried.map((entry) => ({ taskId, fieldId: entry.fieldId, ...entry.columns })),
          skipDuplicates: true,
        });
      }
      const updated = await tx.task.update({ where: { id: taskId }, data, include: forDetails });
      // Reminders "so long before the due date" follow the new due date (spec 4.2).
      if (changes.due !== undefined) await moveRelativeReminders(tx, { taskId }, now);

      // Who is told (spec 7): people newly made responsible; and, when the task was
      // checked off or opened again, its creator and the responsible people. The one who
      // did it is never told.
      if (assigneeIds) {
        const before = new Set(task.assignees.map((assignee) => assignee.user.id));
        const told = await this.notifications.notify(tx, {
          type: "ASSIGNED",
          recipients: assigneeIds.filter((userId) => !before.has(userId)),
          actorId: actor.id,
          taskId,
          title: updated.title,
        });
        notified.push(...told);
      }
      if (doneChange) {
        // Done: the Teams channel of the project reports it as well (D10).
        await queueTeamsReport(tx, {
          projectId: updated.projectId,
          taskId,
          type: "TASK_DONE",
          actorId: actor.id,
        });
      }
      if (doneChange !== undefined) {
        const told = await this.notifications.notify(tx, {
          type: doneChange ? "TASK_DONE" : "TASK_REOPENED",
          // The creator, the responsible people and who watches the task (D7).
          recipients: [
            updated.creatorId,
            ...updated.assignees.map((assignee) => assignee.user.id),
            ...updated.watchers.map((watcher) => watcher.user.id),
          ],
          actorId: actor.id,
          taskId,
          title: updated.title,
        });
        notified.push(...told);
      }
      // The history (A12): every field that changed, done, archive, project and place.
      await this.writeHistory(tx, actor, task, updated, batchId, via);
      if (!recurrence || nextDate === null || !first) return updated;

      const next = await this.createNextInSeries(
        tx,
        updated,
        nextColumn,
        recurrence,
        nextDate,
        actor,
        now,
      );
      changed.push(next.id);
      await this.history.record(tx, [
        {
          taskId: next.id,
          projectId: updated.projectId,
          actorId: actor.id,
          kind: "NEXT_IN_SERIES",
          after: { taskId },
          via,
        },
      ]);
      // The rule moves on to the new task: the one just done can never spawn a second copy.
      return tx.task.update({
        where: { id: taskId },
        data: { recurrence: Prisma.DbNull, nextTaskId: next.id },
        include: forDetails,
      });
    }).catch((error: unknown) => {
      // Somebody reopened the task while this request was archiving it: the database keeps
      // open tasks out of the archive (constraint tasks_archived_only_done).
      if (error instanceof Error && error.message.includes(ARCHIVED_ONLY_DONE)) {
        throw new ApiError(400, "TASK_NOT_DONE", "Only done tasks can be archived");
      }
      // Somebody gave the task a start while this request made it a milestone, or the other
      // way round: the database keeps a start off milestones (C14).
      if (error instanceof Error && error.message.includes(MILESTONE_NO_START)) {
        throw milestoneHasNoStart();
      }
      throw error;
    });
    const after = async () => {
      // Committed: the old board and, after a move, the new one, where the next task is too.
      this.live.project(task.projectId, changed);
      if (moveTo) this.live.project(moveTo, changed);
      // After a move to another project some people may not see its notifications any more:
      // the bells of everybody who has one about it change (spec 4.1).
      const moved = moveTo
        ? await this.prisma.notification.findMany({
            where: { taskId },
            distinct: ["userId"],
            select: { userId: true },
          })
        : [];
      this.live.notifications([...notified, ...moved.map((entry) => entry.userId)]);
    };
    // After a move the role is the one in the new project.
    return {
      updated,
      role: moveTo ? ((await this.projects.roleOf(actor.id, moveTo)) ?? loaded.role) : loaded.role,
      after,
    };
  }

  /**
   * A card moved on the board of a further project (A17): its column and place there change,
   * not those of the task's own project. Into the done column there it checks the task off,
   * out of it it opens the task again; everything else of the request applies as usual.
   */
  private async applyPlacedMove(
    actor: Actor,
    loaded: LoadedTask,
    placement: { readonly projectId: string; readonly columnId: string; readonly to: string },
    changes: UpdateTaskRequest,
    within: Prisma.TransactionClient | undefined,
    batchId: string | undefined,
    via: EventVia | undefined,
  ): Promise<Applied> {
    const { task } = loaded;
    if (changes.projectId !== undefined && changes.projectId !== task.projectId) {
      throw new ApiError(400, "INVALID_INPUT", "Move the task to the project first, then place it");
    }
    const doneColumn =
      (
        await (within ?? this.prisma).column.findFirst({
          where: { projectId: placement.projectId, isDone: true },
          select: { id: true },
        })
      )?.id ?? null;
    const byColumn =
      doneColumn === null || placement.to === placement.columnId
        ? undefined
        : placement.to === doneColumn
          ? true
          : placement.columnId === doneColumn
            ? false
            : undefined;
    if (byColumn !== undefined && changes.done !== undefined && changes.done !== byColumn) {
      throw new ApiError(
        400,
        "INVALID_INPUT",
        "The done column and the field done say opposite things",
      );
    }
    const { columnId: _column, position, ...rest } = changes;
    const done = byColumn ?? rest.done;
    const own: UpdateTaskRequest = {
      ...rest,
      ...(done === undefined || done === task.done ? {} : { done }),
    };
    if (own.done === undefined) delete (own as { done?: boolean }).done;
    let applied: Applied | null = null;
    await this.inTransaction(within, async (tx) => {
      // Every board of the task at once, in the fixed order: the change of "done" below moves
      // the cards on all of them, and a later lock out of order could wait for a request that
      // waits for this one.
      await lockBoards(tx, [task.projectId, placement.projectId, ...loaded.placedIn]);
      if (Object.keys(own).length > 0) {
        applied = await this.applyUpdate(actor, task.id, own, tx, batchId, via);
      }
      // After "done" put every card in its place: this one goes where it was dropped.
      await this.placeOnBoard(
        tx,
        task.id,
        placement.to,
        position ?? ((done ?? task.done) ? "BOTTOM" : "OPEN_END"),
        placement.projectId,
      );
    });
    const result = applied as Applied | null;
    if (result) return result;
    return {
      updated: await (within ?? this.prisma).task.findUniqueOrThrow({
        where: { id: task.id },
        include: forDetails,
      }),
      role: loaded.role,
      after: () => {
        this.live.project(placement.projectId, [task.id]);
        return Promise.resolve();
      },
    };
  }

  /**
   * Checking off and opening again move the card on every board of the task (A17, C11): done,
   * to the top of the done column of each further project that has one, else to the bottom of
   * its column; open again, behind the open tasks of its column, or of the first other column
   * if it lay in the done column.
   */
  private async followDone(
    tx: Prisma.TransactionClient,
    taskId: string,
    done: boolean,
  ): Promise<void> {
    const placements = await tx.taskPlacement.findMany({
      where: { taskId },
      select: { projectId: true, columnId: true },
    });
    for (const placement of placements) {
      const columns = await tx.column.findMany({
        where: { projectId: placement.projectId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, isDone: true },
      });
      const doneColumn = columns.find((column) => column.isDone);
      const place = (columnId: string, position: Place) =>
        this.placeOnBoard(tx, taskId, columnId, position, placement.projectId);
      if (done) {
        if (!doneColumn) await place(placement.columnId, "BOTTOM");
        else if (placement.columnId !== doneColumn.id) await place(doneColumn.id, 0);
      } else if (placement.columnId === doneColumn?.id) {
        const other = columns.find((column) => !column.isDone);
        if (other) await place(other.id, "OPEN_END");
      } else {
        await place(placement.columnId, "OPEN_END");
      }
    }
  }

  /** Writes the entries of a change of one task (A12), in its transaction. */
  private async writeHistory(
    tx: Prisma.TransactionClient,
    actor: Actor,
    before: TaskForDetails,
    after: TaskForDetails,
    batchId: string | undefined,
    via: EventVia | undefined,
  ): Promise<void> {
    const columns = await tx.column.findMany({
      where: { id: { in: [before.columnId, after.columnId] } },
      select: { id: true, name: true },
    });
    const name = new Map(columns.map((column) => [column.id, column.name]));
    const changes = changesOf(before, after, (id) => name.get(id) ?? null);
    await this.history.record(
      tx,
      changes.map((change) => ({
        ...change,
        taskId: before.id,
        projectId: before.projectId,
        actorId: actor.id,
        batchId,
        via,
      })),
    );
  }

  /** Runs `work` in the transaction given, or in one of its own. */
  private inTransaction<T>(
    within: Prisma.TransactionClient | undefined,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return within ? work(within) : this.prisma.$transaction(work);
  }

  /**
   * Puts a task at a place in a column of its project (C1, spec 4.4). The place counts
   * among the tasks the board shows; tasks in the archive and in the trash keep their place
   * between the others, so that they come back where they were.
   *
   * "BOTTOM" is for a task that is checked off where there is no done column. It leaves the
   * numbers of the others as they are, so that "Rückgängig" still finds the old place among
   * them. "OPEN_END" is the place of an open task: behind the last open one, above what is
   * done at the bottom.
   *
   * The order belongs to everybody: the caller holds the lock of the board (lockBoards), so
   * two people dragging at once cannot leave two cards at the same place.
   */
  private async placeOnBoard(
    tx: Prisma.TransactionClient,
    taskId: string,
    columnId: string,
    position: Place,
    /** The further project whose card moves (A17); without it the task's own card. */
    placedIn?: string,
  ): Promise<void> {
    if (position === "BOTTOM") {
      const place = { columnId, position: await endOfColumn(tx, columnId, false) };
      if (placedIn === undefined) {
        await tx.task.update({ where: { id: taskId }, data: place });
      } else {
        await tx.taskPlacement.update({
          where: { taskId_projectId: { taskId, projectId: placedIn } },
          data: place,
        });
      }
      return;
    }
    // The cards of the column in the order of the board: its own tasks and the cards of other
    // projects placed there (A17), each with its place. Only shown ones count for `position`.
    const [own, placed] = await Promise.all([
      tx.task.findMany({
        where: { columnId },
        select: { id: true, position: true, done: true, deletedAt: true, archivedAt: true },
      }),
      tx.taskPlacement.findMany({
        where: { columnId },
        select: {
          taskId: true,
          projectId: true,
          position: true,
          task: { select: { done: true, deletedAt: true, archivedAt: true } },
        },
      }),
    ]);
    const cards = [
      ...own.map((task) => ({
        key: `task:${task.id}`,
        id: task.id,
        position: task.position,
        done: task.done,
        shown: task.deletedAt === null && task.archivedAt === null,
      })),
      ...placed.map((entry) => ({
        key: `placed:${entry.taskId}`,
        id: entry.taskId,
        position: entry.position,
        done: entry.task.done,
        shown: entry.task.deletedAt === null && entry.task.archivedAt === null,
      })),
    ].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
    const moving = placedIn === undefined ? `task:${taskId}` : `placed:${taskId}`;
    const others = cards.filter((card) => card.key !== moving);
    const shown = others.filter((card) => card.shown);
    // Before the shown card that stands at the wanted place now; past the end: behind the last
    // one that is shown.
    const wanted =
      position === "OPEN_END" ? shown.findLastIndex((card) => !card.done) + 1 : position;
    const before = shown[wanted];
    const last = shown.at(-1);
    const at = before ? others.indexOf(before) : last ? others.indexOf(last) + 1 : 0;
    const order = [...others.slice(0, at).map((card) => card.key), moving];
    order.push(...others.slice(at).map((card) => card.key));

    if (placedIn === undefined) {
      await tx.task.update({
        where: { id: taskId },
        data: { columnId, position: order.indexOf(moving) },
      });
    } else {
      await tx.taskPlacement.update({
        where: { taskId_projectId: { taskId, projectId: placedIn } },
        data: { columnId, position: order.indexOf(moving) },
      });
    }
    const shifted = others.filter((card) => order.indexOf(card.key) !== card.position);
    const tasks = shifted.filter((card) => card.key.startsWith("task:"));
    if (tasks.length > 0) {
      // In one statement, and without touching "updated at": these tasks were not changed.
      await tx.$executeRaw`
        UPDATE tasks AS t SET position = moved.position
        FROM (VALUES ${Prisma.join(
          tasks.map((card) => Prisma.sql`(${card.id}::uuid, ${order.indexOf(card.key)}::int)`),
        )}) AS moved(id, position)
        WHERE t.id = moved.id`;
    }
    const cardsPlaced = shifted.filter((card) => card.key.startsWith("placed:"));
    if (cardsPlaced.length > 0) {
      await tx.$executeRaw`
        UPDATE task_placements AS p SET position = moved.position
        FROM (VALUES ${Prisma.join(
          cardsPlaced.map(
            (card) => Prisma.sql`(${card.id}::uuid, ${order.indexOf(card.key)}::int)`,
          ),
        )}) AS moved(task_id, position)
        WHERE p.task_id = moved.task_id AND p.column_id = ${columnId}::uuid`;
    }
  }

  /**
   * The next task of a series, as a copy of the one just checked off (spec 4.2): title,
   * description, labels and responsible people stay, the checklist is open again, reminders
   * "before the due date" are set anew for the new date. Comments, files and reminders at a
   * fixed time stay with the old task.
   */
  private async createNextInSeries(
    tx: Prisma.TransactionClient,
    done: TaskForDetails,
    columnId: string,
    recurrence: RecurrenceRule,
    dueDate: string,
    actor: Actor,
    now: Date,
  ): Promise<{ id: string }> {
    const position = await endOfColumn(tx, columnId, true);
    // A time of day stays the same on the clocks of the person who checks off, also across
    // a clock change. That person may live in another time zone than the one who set the
    // time, with another calendar day at that moment: so the moment moves by as many days
    // as the date does.
    const days = daysBetween(dayOf(done.dueDate) ?? dueDate, dueDate);
    // The start keeps its distance to the due date (A3).
    const start = dayOf(done.startDate);
    const lead = start === null ? null : daysBetween(start, dayOf(done.dueDate) ?? dueDate);
    // So does the hard deadline (A20).
    const deadline = dayOf(done.deadline);
    const dueAt = done.dueAt
      ? zonedTimeToInstant(
          addDays(dateInZone(done.dueAt, actor.timezone), days),
          timeInZone(done.dueAt, actor.timezone),
          actor.timezone,
        )
      : null;
    // The next task and its copied parts carry the moment of the check-off: so "Rückgängig"
    // (V52) knows which check-off made it, and whether anybody has worked on it since.
    const madeAt = done.doneAt ?? now;
    const next = await tx.task.create({
      data: {
        createdAt: madeAt,
        updatedAt: madeAt,
        projectId: done.projectId,
        columnId,
        title: done.title,
        description: done.description,
        priority: done.priority,
        starred: done.starred,
        customerId: done.customerId,
        creatorId: done.creatorId,
        position,
        dueDate: new Date(`${dueDate}T00:00:00.000Z`),
        dueAt,
        startDate: lead === null ? null : dayColumn(addDays(dueDate, -lead)),
        deadline: deadline === null ? null : dayColumn(addDays(deadline, days)),
        milestone: done.milestone,
        recurrence,
        seriesId: done.seriesId ?? done.id,
        labels: { create: done.labels.map(({ label }) => ({ labelId: label.id })) },
        assignees: { create: done.assignees.map(({ user }) => ({ userId: user.id })) },
        // The estimate goes along; the time spent belongs to the done task (A16).
        estimateMinutes: done.estimateMinutes,
        // A watched series stays watched (D7).
        watchers: { create: done.watchers.map(({ user }) => ({ userId: user.id })) },
        // The values of own fields go along (A15): the next task is in the same project.
        fieldValues: {
          create: done.fieldValues.map(({ fieldId, text, number, date, optionId }) => ({
            fieldId,
            text,
            number,
            date,
            optionId,
          })),
        },
        subtasks: {
          create: done.subtasks.map(({ title, position, minutes }) => ({
            title,
            position,
            minutes,
            done: false,
            createdAt: madeAt,
            updatedAt: madeAt,
          })),
        },
      },
      select: { id: true },
    });

    const reminders = await tx.reminder.findMany({
      where: { taskId: done.id, kind: "RELATIVE" },
      select: { userId: true, offsetMinutes: true, user: { select: { timezone: true } } },
    });
    for (const reminder of reminders) {
      const remindAt = relativeReminderInstant(
        { dueDate, dueAt },
        reminder.offsetMinutes ?? 0,
        reminder.user.timezone,
      );
      await tx.reminder.create({
        data: {
          taskId: next.id,
          userId: reminder.userId,
          kind: "RELATIVE",
          offsetMinutes: reminder.offsetMinutes,
          createdAt: madeAt,
          remindAt,
          ...statusFor(remindAt, now),
        },
      });
    }
    // The next task stands in the same further projects (A17), each time in the first column
    // there that is not the done column, at its end.
    const placements = await tx.taskPlacement.findMany({
      where: { taskId: done.id },
      orderBy: [{ createdAt: "asc" }, { projectId: "asc" }],
      select: { projectId: true, addedById: true },
    });
    for (const placement of placements) {
      const columns = await tx.column.findMany({
        where: { projectId: placement.projectId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, isDone: true },
      });
      const column = columns.find((entry) => !entry.isDone) ?? columns[0];
      if (!column) continue;
      await tx.taskPlacement.create({
        data: {
          taskId: next.id,
          projectId: placement.projectId,
          columnId: column.id,
          position: await endOfColumn(tx, column.id, true),
          addedById: placement.addedById,
          createdAt: madeAt,
        },
      });
    }
    return next;
  }

  /**
   * Takes a check-off of a moment ago back (V52, G5): the task is open again and stands where
   * it stood before, in its column and at its place among the cards that are still there. A
   * repeating task takes its rule back, and the next task of the series that the check-off
   * made goes away for good, as long as nobody has worked on it. When somebody has, the
   * check-off stays: two open tasks of one series would make a third one later.
   */
  async undoDone(actor: Actor, taskId: string, before: UndoDoneRequest): Promise<TaskDetails> {
    const { updated, role, after } = await this.applyUndoDone(actor, taskId, before);
    await after();
    return this.details(actor.id, updated, role);
  }

  /**
   * After the way back of a move of many tasks (G4): the task, back in its project, goes to
   * this place of the column it had there, as long as that column is still one of the project.
   * The done column takes only a done task; a done task may stand in any column (spec
   * 4.4). Else it stays where the move put it. The caller holds the lock of the board.
   */
  async placeBack(
    tx: Prisma.TransactionClient,
    taskId: string,
    columnId: string,
    index: number,
  ): Promise<void> {
    const task = await tx.task.findUnique({
      where: { id: taskId },
      select: { projectId: true, done: true },
    });
    if (!task) return;
    const column = await tx.column.findFirst({
      where: { id: columnId, projectId: task.projectId },
      select: { isDone: true },
    });
    if (!column || (column.isDone && !task.done)) return;
    await this.placeOnBoard(tx, taskId, columnId, index);
  }

  /** Taking a check-off back, without telling anybody yet; see applyUpdate. */
  async applyUndoDone(
    actor: Actor,
    taskId: string,
    before: UndoDoneRequest,
    within?: Prisma.TransactionClient,
  ): Promise<Applied> {
    const loaded = await this.load(actor.id, taskId, "EDIT", undefined, within);
    const { task, role, placedIn } = loaded;
    if (!task.done) throw new ApiError(400, "TASK_NOT_DONE", "The task is open already");
    // Taking a check-off back takes the task out of the archive too: its own project's (A17).
    if (task.archivedAt !== null) this.requireHome(loaded);
    const undone = await this.inTransaction(within, async (tx) => {
      // The cards on the boards of the further projects come out of the done column too (A17).
      await lockBoards(tx, [task.projectId, ...placedIn]);
      const current = await tx.task.findFirst({
        where: { id: taskId, deletedAt: null },
        select: { projectId: true, columnId: true, done: true, doneAt: true, nextTaskId: true },
      });
      if (!current) throw new ApiError(404, "NOT_FOUND", "Task not found");
      if (current.projectId !== task.projectId) {
        throw new ApiError(409, "TASK_MOVED", "The task was moved to another project");
      }
      if (!current.done) throw new ApiError(400, "TASK_NOT_DONE", "The task is open already");
      // A way back of a moment ago, not a second way to delete things days later.
      const doneAt = current.doneAt?.getTime() ?? 0;
      if (Date.now() - doneAt > UNDO_WITHIN) {
        throw new ApiError(409, "UNDO_TOO_LATE", "The check-off is too long ago to take back");
      }

      const data: Prisma.TaskUncheckedUpdateInput = { done: false, doneAt: null, archivedAt: null };
      /** The next task of the series that goes away, for the live event after the commit. */
      let removed: { id: string; projectId: string } | null = null;
      const made = current.nextTaskId
        ? await tx.task.findUnique({
            where: { id: current.nextTaskId },
            select: { createdAt: true },
          })
        : null;
      // Only the next task that this check-off made goes: it carries the moment of the
      // check-off. One from an earlier check-off (the task was opened by hand and ticked once
      // more) stays, and keeps the rule.
      if (current.nextTaskId && made?.createdAt.getTime() === doneAt) {
        const madeAt = made.createdAt;
        const next = await tx.task.findUnique({
          where: { id: current.nextTaskId },
          select: {
            id: true,
            projectId: true,
            recurrence: true,
            done: true,
            deletedAt: true,
            createdAt: true,
            updatedAt: true,
            _count: {
              select: {
                comments: true,
                attachments: true,
                myDay: true,
                // Checklist items ticked or changed, and reminders set after it was made:
                // the copied ones were made in the same moment as the task.
                subtasks: { where: { OR: [{ done: true }, { updatedAt: { gt: madeAt } }] } },
                reminders: { where: { createdAt: { gt: madeAt } } },
                // Somebody relates other tasks to it (A14): that is work on it too.
                relationsFrom: true,
                relationsTo: true,
              },
            },
          },
        });
        if (next) {
          // Untouched: open, not in the trash, never changed since it was made, no relation, no comment,
          // no file, not
          // on anybody's "Mein Tag", no ticked or changed checklist item, no new reminder.
          const untouched =
            !next.done &&
            next.deletedAt === null &&
            next.updatedAt.getTime() === madeAt.getTime() &&
            next._count.comments === 0 &&
            next._count.attachments === 0 &&
            next._count.myDay === 0 &&
            next._count.subtasks === 0 &&
            next._count.reminders === 0 &&
            next._count.relationsFrom === 0 &&
            next._count.relationsTo === 0;
          if (!untouched) {
            throw new ApiError(
              409,
              "SERIES_MOVED_ON",
              "The next task of the series has been worked on already",
            );
          }
          await tx.task.delete({ where: { id: next.id } });
          removed = { id: next.id, projectId: next.projectId };
          // The rule comes back to this task, which is the open one of the series again.
          data.recurrence = next.recurrence ?? Prisma.DbNull;
          data.nextTaskId = null;
        }
      }

      // Back to the column it came from, if that is still an open column of the project;
      // else to the first open column. Its place there: before the first card that stood
      // behind it, by the stored order, which the check-off did not change.
      const columns = await tx.column.findMany({
        where: { projectId: task.projectId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, isDone: true },
      });
      const open = columns.filter((column) => !column.isDone);
      // Ticked on the board of a further project (A17): the place given is one there. That
      // card goes back to it; the card in the task's own project leaves the done column as on
      // opening a task again.
      const there =
        placedIn.length === 0
          ? null
          : await tx.column.findFirst({
              where: { id: before.columnId, isDone: false, projectId: { in: [...placedIn] } },
              select: { projectId: true },
            });
      if (there) {
        // The cards ahead of the old place, counted before any card moves: leaving the done
        // column numbers the open columns anew.
        const shown = { deletedAt: null, archivedAt: null };
        const [own, placed] = await Promise.all([
          tx.task.count({
            where: {
              columnId: before.columnId,
              id: { not: taskId },
              ...shown,
              position: { lt: before.position },
            },
          }),
          tx.taskPlacement.count({
            where: {
              columnId: before.columnId,
              taskId: { not: taskId },
              task: shown,
              position: { lt: before.position },
            },
          }),
        ]);
        const doneColumn = columns.find((column) => column.isDone);
        const first = open[0];
        const leaves = current.columnId === doneColumn?.id ? first?.id : current.columnId;
        if (leaves) await this.placeOnBoard(tx, taskId, leaves, "OPEN_END");
        await this.followDone(tx, taskId, false);
        await this.placeOnBoard(tx, taskId, before.columnId, own + placed, there.projectId);
      } else {
        const columnId =
          open.find((column) => column.id === before.columnId)?.id ??
          (columns.some((column) => column.isDone) ? open[0]?.id : current.columnId) ??
          current.columnId;
        const ahead = await tx.task.count({
          where: {
            columnId,
            id: { not: taskId },
            deletedAt: null,
            archivedAt: null,
            position: { lt: before.position },
          },
        });
        await this.placeOnBoard(tx, taskId, columnId, ahead);
        await this.followDone(tx, taskId, false);
      }

      const reopened = await tx.task.update({ where: { id: taskId }, data, include: forDetails });
      await this.history.record(tx, [
        { taskId, projectId: task.projectId, actorId: actor.id, kind: "REOPENED" },
      ]);
      const notified = await this.notifications.notify(tx, {
        type: "TASK_REOPENED",
        recipients: [
          reopened.creatorId,
          ...reopened.assignees.map((assignee) => assignee.user.id),
          ...reopened.watchers.map((watcher) => watcher.user.id),
        ],
        actorId: actor.id,
        taskId,
        title: reopened.title,
      });
      return { reopened, notified, removed };
    });
    const after = () => {
      // The next task normally lies on the same board; it may have stayed behind after a move.
      this.live.project(task.projectId, [taskId]);
      if (undone.removed) this.live.project(undone.removed.projectId, [undone.removed.id]);
      this.live.notifications(undone.notified);
      return Promise.resolve();
    };
    return { updated: undone.reopened, role, after };
  }

  /** Moves the task to the trash (soft delete). */
  async remove(userId: string, taskId: string): Promise<void> {
    await (
      await this.applyTrash(userId, taskId, true)
    )();
  }

  /**
   * Puts a task into the trash (`true`) or takes it out (`false`), without telling anybody
   * yet; returns what tells them. See applyUpdate.
   */
  async applyTrash(
    userId: string,
    taskId: string,
    trash: boolean,
    within?: Prisma.TransactionClient,
    batchId?: string,
  ): Promise<() => Promise<void>> {
    const loaded = trash ? await this.load(userId, taskId, "EDIT") : null;
    // The trash belongs to the task's own project (A17).
    if (loaded) this.requireHome(loaded);
    const task = loaded
      ? loaded.task
      : await this.prisma.task.findFirst({
          where: { id: taskId, deletedAt: { not: null } },
          select: { projectId: true },
        });
    if (!task) throw new ApiError(404, "NOT_FOUND", "Task not found");
    if (!trash) await this.projects.requireRole(userId, task.projectId, "EDIT", "Task not found");
    // Its notifications are hidden while it is in the trash: the bells of their recipients
    // change, as on restoring (TrashService.restore).
    const told = await this.prisma.notification.findMany({
      where: { taskId },
      distinct: ["userId"],
      select: { userId: true },
    });
    await this.inTransaction(within, async (tx) => {
      await tx.task.update({
        where: { id: taskId },
        data: { deletedAt: trash ? new Date() : null },
      });
      await this.history.record(tx, [
        {
          taskId,
          projectId: task.projectId,
          actorId: userId,
          kind: trash ? "TRASHED" : "RESTORED",
          batchId,
        },
      ]);
    });
    return () => {
      this.live.project(task.projectId, [taskId]);
      this.live.notifications(told.map((entry) => entry.userId));
      return Promise.resolve();
    };
  }

  /** Adds an item at the end of the task's checklist (A8). */
  async addSubtask(
    userId: string,
    taskId: string,
    item: {
      title: string;
      done?: boolean | undefined;
      position?: number | undefined;
      minutes?: number | null | undefined;
    },
  ): Promise<TaskDetails> {
    const { task } = await this.load(userId, taskId, "EDIT");
    const done = item.done ?? false;
    const minutes = item.minutes ?? null;
    if (item.position === undefined) {
      const last = await this.prisma.subtask.aggregate({
        where: { taskId },
        _max: { position: true },
      });
      await this.prisma.subtask.create({
        data: {
          taskId,
          title: item.title,
          done,
          minutes,
          position: (last._max.position ?? -1) + 1,
        },
      });
      await this.history.record(this.prisma, [
        {
          taskId,
          projectId: task.projectId,
          actorId: userId,
          kind: "SUBTASK_ADDED",
          after: { title: item.title },
        },
      ]);
    } else {
      // At a place: the items from there move down by one (V52, an item that comes back).
      const position = item.position;
      await this.prisma.$transaction(async (tx) => {
        await tx.subtask.updateMany({
          where: { taskId, position: { gte: position } },
          data: { position: { increment: 1 } },
        });
        await tx.subtask.create({ data: { taskId, title: item.title, done, minutes, position } });
        await this.history.record(tx, [
          {
            taskId,
            projectId: task.projectId,
            actorId: userId,
            kind: "SUBTASK_ADDED",
            after: { title: item.title },
          },
        ]);
      });
    }
    this.live.project(task.projectId, [taskId]);
    return this.get(userId, taskId);
  }

  /**
   * Takes over parts of a suggestion (K5): checklist items at the end of the list, and text
   * at the end of the description. Both together or neither.
   */
  async applySuggestion(
    userId: string,
    taskId: string,
    parts: { subtasks: readonly string[]; description: string },
  ): Promise<TaskDetails> {
    const { task: loaded } = await this.load(userId, taskId, "EDIT");
    await this.prisma.$transaction(async (tx) => {
      // The row is held while it is read and written: two people adding to the same
      // description do not lose each other's text.
      const [task] = await tx.$queryRaw<{ description: string }[]>`
        SELECT description FROM tasks WHERE id = ${taskId}::uuid FOR UPDATE`;
      if (!task) throw new ApiError(404, "NOT_FOUND", "Task not found");
      if (parts.description !== "") {
        const description =
          task.description.trim() === ""
            ? parts.description
            : `${task.description.trimEnd()}\n\n${parts.description}`;
        if (description.length > DESCRIPTION_MAX) {
          throw new ApiError(400, "DESCRIPTION_TOO_LONG", "The description would get too long");
        }
        await tx.task.update({ where: { id: taskId }, data: { description } });
        await this.history.record(tx, [
          {
            taskId,
            projectId: loaded.projectId,
            actorId: userId,
            kind: "CHANGED",
            field: "description",
          },
        ]);
      }
      if (parts.subtasks.length > 0) {
        const last = await tx.subtask.aggregate({ where: { taskId }, _max: { position: true } });
        const start = (last._max.position ?? -1) + 1;
        await tx.subtask.createMany({
          data: parts.subtasks.map((title, index) => ({ taskId, title, position: start + index })),
        });
        await this.history.record(
          tx,
          parts.subtasks.map((title) => ({
            taskId,
            projectId: loaded.projectId,
            actorId: userId,
            kind: "SUBTASK_ADDED" as const,
            after: { title },
          })),
        );
      }
    });
    if (parts.description !== "" || parts.subtasks.length > 0) {
      this.live.project(loaded.projectId, [taskId]);
    }
    return this.get(userId, taskId);
  }

  /**
   * Creates the tasks a user chose from "Aufgaben aus Text oder Bild" (K12, K13), in the
   * project or list given, or in the user's inbox. The right is checked at the target, and
   * every customer must be active.
   */
  async createFromDrafts(
    actor: Actor,
    projectId: string | null,
    drafts: CreateTasksFromDraftsRequest["tasks"],
  ): Promise<CreatedFromDrafts> {
    const target = projectId ?? (await this.projects.inbox(actor.id)).id;
    await this.projects.requireRole(actor.id, target, "EDIT");
    for (const customerId of new Set(drafts.flatMap((draft) => draft.customerId ?? []))) {
      await this.projects.requireActiveCustomer(customerId);
    }
    const created: string[] = [];
    for (const draft of drafts) {
      const task = await this.create(actor, target, {
        title: draft.title,
        description: draft.description,
        ...(draft.due === null ? {} : { due: { date: draft.due, time: null } }),
        priority: draft.priority,
      });
      if (draft.customerId !== null) {
        await this.prisma.task.update({
          where: { id: task.id },
          data: { customerId: draft.customerId },
        });
      }
      created.push(task.id);
    }
    // Once more for all of them: the customers were set after each task's own event.
    if (created.length > 0) this.live.project(target, created);
    return { projectId: target, count: drafts.length };
  }

  /**
   * Creates the tasks a user chose from "Aufgaben ergänzen" (K18) in open columns of the
   * project: all of them or, when one does not fit, none.
   */
  async createForProject(
    actor: Actor,
    projectId: string,
    drafts: ApplyExtendRequest["tasks"],
  ): Promise<CreatedFromDrafts> {
    await this.projects.requireRole(actor.id, projectId, "EDIT");
    const created = await this.prisma.$transaction(
      async (tx) => {
        await lockBoards(tx, [projectId]);
        const open = new Set(
          (
            await tx.column.findMany({ where: { projectId, isDone: false }, select: { id: true } })
          ).map((column) => column.id),
        );
        if (drafts.some((draft) => !open.has(draft.columnId))) {
          throw new ApiError(400, "UNKNOWN_COLUMN", "Not an open column of this project");
        }
        const ids: string[] = [];
        for (const draft of drafts) {
          const { task } = await this.insert(
            tx,
            actor,
            projectId,
            {
              title: draft.title,
              description: draft.description,
              columnId: draft.columnId,
              ...(draft.due === null ? {} : { due: { date: draft.due, time: null } }),
            },
            { subtasks: draft.subtasks.map((title) => ({ title, minutes: null })) },
            { assigneeIds: undefined },
          );
          ids.push(task.id);
        }
        return ids;
      },
      { timeout: 20_000 },
    );
    this.live.project(projectId, created);
    return { projectId, count: created.length };
  }

  /** Adds steps as checklist items at the end, with their minutes (K11). */
  async addSteps(
    userId: string,
    taskId: string,
    steps: readonly { title: string; minutes: number | null }[],
  ): Promise<TaskDetails> {
    const { task } = await this.load(userId, taskId, "EDIT");
    await this.prisma.$transaction(async (tx) => {
      const last = await tx.subtask.aggregate({ where: { taskId }, _max: { position: true } });
      const start = (last._max.position ?? -1) + 1;
      await tx.subtask.createMany({
        data: steps.map((step, index) => ({
          taskId,
          title: step.title,
          minutes: step.minutes,
          position: start + index,
        })),
      });
      await this.history.record(
        tx,
        steps.map((step) => ({
          taskId,
          projectId: task.projectId,
          actorId: userId,
          kind: "SUBTASK_ADDED" as const,
          after: { title: step.title },
        })),
      );
    });
    this.live.project(task.projectId, [taskId]);
    return this.get(userId, taskId);
  }

  /** Renames a checklist item, checks it off or sets its minutes. */
  async updateSubtask(
    userId: string,
    subtaskId: string,
    changes: {
      title?: string | undefined;
      done?: boolean | undefined;
      minutes?: number | null | undefined;
    },
  ): Promise<TaskDetails> {
    const { taskId, projectId } = await this.taskOfSubtask(userId, subtaskId);
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.subtask.findUniqueOrThrow({
        where: { id: subtaskId },
        select: { title: true, done: true, minutes: true },
      });
      const after = await tx.subtask.update({
        where: { id: subtaskId },
        data: {
          ...(changes.title === undefined ? {} : { title: changes.title }),
          ...(changes.done === undefined ? {} : { done: changes.done }),
          ...(changes.minutes === undefined ? {} : { minutes: changes.minutes }),
        },
        select: { title: true, done: true, minutes: true },
      });
      if (JSON.stringify(before) === JSON.stringify(after)) return;
      await this.history.record(tx, [
        { taskId, projectId, actorId: userId, kind: "SUBTASK_CHANGED", before, after },
      ]);
    });
    this.live.project(projectId, [taskId]);
    return this.get(userId, taskId);
  }

  async removeSubtask(userId: string, subtaskId: string): Promise<TaskDetails> {
    const { taskId, projectId } = await this.taskOfSubtask(userId, subtaskId);
    await this.prisma.$transaction(async (tx) => {
      const removed = await tx.subtask.delete({
        where: { id: subtaskId },
        select: { title: true },
      });
      await this.history.record(tx, [
        { taskId, projectId, actorId: userId, kind: "SUBTASK_REMOVED", before: removed },
      ]);
    });
    this.live.project(projectId, [taskId]);
    return this.get(userId, taskId);
  }

  /** The task a checklist item belongs to, and its project, if the user may edit that task. */
  private async taskOfSubtask(
    userId: string,
    subtaskId: string,
  ): Promise<{ taskId: string; projectId: string }> {
    const subtask = await this.prisma.subtask.findUnique({
      where: { id: subtaskId },
      select: { taskId: true },
    });
    if (!subtask) throw new ApiError(404, "NOT_FOUND", SUBTASK_NOT_FOUND);
    const { task } = await this.load(userId, subtask.taskId, "EDIT", SUBTASK_NOT_FOUND);
    return { taskId: subtask.taskId, projectId: task.projectId };
  }

  /**
   * Checks that the user has at least the given role for the task and tells the project and
   * the role; throws like every other access to a task otherwise. For the parts of a task that
   * live in their own module.
   * @param notFound text of the 404 answer. A part of a task (comment, file, checklist item)
   *   passes its own text, so that "no such part" and "a part of a task you may not know
   *   about" give exactly the same answer.
   */
  async requireAccess(
    userId: string,
    taskId: string,
    minimum: ProjectRole,
    notFound?: string,
  ): Promise<{ projectId: string; role: ProjectRole }> {
    const { task, role } = await this.load(userId, taskId, minimum, notFound);
    return { projectId: task.projectId, role };
  }

  /** Of these projects, those the user sees. */
  private async projectsSeen(userId: string, projectIds: readonly string[]): Promise<string[]> {
    return (
      await this.prisma.project.findMany({
        where: { id: { in: [...projectIds] }, ...this.projects.accessibleWhere(userId) },
        select: { id: true },
      })
    ).map((project) => project.id);
  }

  /**
   * Like requireAccess with "Bearbeiten", and the right to edit the task's own project as
   * well (A17): for what ends in the trash or the archive, e.g. the source of a merge.
   */
  async requireHomeAccess(
    userId: string,
    taskId: string,
  ): Promise<{ projectId: string; role: ProjectRole }> {
    const loaded = await this.load(userId, taskId, "EDIT");
    this.requireHome(loaded);
    return { projectId: loaded.task.projectId, role: loaded.role };
  }

  /** Label ids without duplicates, or undefined when the request does not touch them. */
  private async checkLabels(
    labelIds: readonly string[] | undefined,
  ): Promise<string[] | undefined> {
    if (labelIds === undefined) return undefined;
    const wanted = [...new Set(labelIds)];
    const known = await this.prisma.label.count({ where: { id: { in: wanted } } });
    if (known !== wanted.length) throw new ApiError(400, "UNKNOWN_LABEL", "A label does not exist");
    return wanted;
  }

  /**
   * A task can only be assigned to people with access to its project (spec 4.1), or to
   * one of the further projects it stands in (A17).
   * Returns the ids without duplicates, or undefined when the request does not touch them.
   * @param alreadyAssigned the people assigned before this request
   */
  private async checkAssignees(
    projectIds: readonly string[],
    assigneeIds: readonly string[] | undefined,
    alreadyAssigned: readonly string[] = [],
  ): Promise<string[] | undefined> {
    if (assigneeIds === undefined) return undefined;
    const wanted = [...new Set(assigneeIds)];
    if (wanted.length === 0) return wanted;
    // Somebody who lost access stays assigned until they are taken off; only people who are
    // newly assigned must have access. Otherwise one such person would block every change.
    // A task in several projects (A17): people with access to any of them.
    const allowed = new Set(alreadyAssigned);
    for (const projectId of projectIds) {
      for (const person of await this.projects.peopleWithAccess(projectId)) allowed.add(person.id);
    }
    if (wanted.some((id) => !allowed.has(id))) {
      throw new ApiError(
        400,
        "ASSIGNEE_WITHOUT_ACCESS",
        "A task can only be assigned to people with access to the project",
      );
    }
    return wanted;
  }

  /**
   * The values of own fields to write (A15): every field must belong to the project, every
   * value fit the kind of its field; null takes a value away.
   */
  private async checkFields(
    projectIds: readonly string[],
    values: Readonly<Record<string, string | number | null>>,
  ): Promise<FieldWrite[]> {
    const ids = Object.keys(values);
    if (ids.length === 0) return [];
    const fields = await this.prisma.projectField.findMany({
      where: { projectId: { in: [...projectIds] }, id: { in: ids } },
    });
    return ids.map((fieldId) => {
      const field = fields.find((entry) => entry.id === fieldId);
      if (!field)
        throw new ApiError(400, "UNKNOWN_FIELD", "The field does not belong to the project");
      const value = values[fieldId] ?? null;
      if (value === null) return { fieldId, columns: null };
      const checked = fieldValueFor({ kind: field.kind, options: optionsOf(field.options) }, value);
      if (checked === null) {
        throw new ApiError(400, "INVALID_FIELD_VALUE", "The value does not fit the field");
      }
      return { fieldId, columns: columnsOf(field.kind, checked) };
    });
  }

  /**
   * Watching a task (D7, spec 4.19): whoever can read it may watch it, and is then told
   * of its comments and of it being done or opened again. Both ways are idempotent.
   */
  async watch(userId: string, taskId: string, on: boolean): Promise<WatchInfo> {
    const { task } = await this.load(userId, taskId, "READ");
    const key = { taskId_userId: { taskId, userId } };
    if (on) {
      const already = await this.prisma.taskWatcher.findUnique({ where: key });
      if (!already) {
        if ((await this.prisma.taskWatcher.count({ where: { taskId } })) >= WATCHERS_MAX) {
          throw new ApiError(409, "TOO_MANY_WATCHERS", "The task has the most watchers it can");
        }
        await this.prisma.taskWatcher.upsert({
          where: key,
          create: { taskId, userId },
          update: {},
        });
      }
    } else {
      await this.prisma.taskWatcher.deleteMany({ where: { taskId, userId } });
    }
    const watchers = await this.prisma.taskWatcher.count({ where: { taskId } });
    // The other tabs of the user, and the readers of the task, show the new state.
    this.live.project(task.projectId, [taskId]);
    return { watching: on, watchers };
  }

  /**
   * Loads a task and checks the user's role at it: the strongest of its home project and the
   * further projects it stands in (A17). A task nobody lets the user see, a task in the trash
   * and an unknown id all read as "not found".
   */
  private async load(
    userId: string,
    taskId: string,
    minimum: ProjectRole,
    notFound = "Task not found",
    /** A transaction that may have changed the task already: what it sees counts. */
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<LoadedTask> {
    const task = await db.task.findFirst({
      where: { id: taskId, deletedAt: null },
      include: forDetails,
    });
    if (!task) throw new ApiError(404, "NOT_FOUND", notFound);
    const placedIn = (
      await db.taskPlacement.findMany({
        where: { taskId, project: { deletedAt: null, archivedAt: null } },
        select: { projectId: true },
      })
    ).map((placement) => placement.projectId);
    // Refuses like the project itself would: not found, forbidden, or archived (C5).
    const { role, homeRole, homeGranted } = await this.projects.requireTaskRole(
      userId,
      task.projectId,
      placedIn,
      minimum,
      notFound,
    );
    return { task, role, homeRole, homeGranted, placedIn };
  }

  /**
   * Some changes belong to the task's own project (A17): the trash, moving it, the archive.
   * A role that only comes from a further project is not enough for them.
   */
  private requireHome(loaded: LoadedTask): void {
    if (hasProjectRole(loaded.homeRole, "EDIT")) return;
    if (hasProjectRole(loaded.homeGranted, "EDIT")) {
      throw new ApiError(409, "PROJECT_ARCHIVED", "The project is archived; restore it first");
    }
    throw new ApiError(
      403,
      "NEEDS_HOME_PROJECT",
      "Only possible with the right to edit the task's own project",
    );
  }
}

/** Where a card goes in a column: a place among the shown ones, or one of its two ends. */
type Place = number | "BOTTOM" | "OPEN_END";

/**
 * The place for a card that comes to the end of a column, among its tasks and the cards placed
 * there (A17): a done one behind everything, an open one behind the last open one. What is
 * done at the bottom (spec 4.4) makes room for it. The caller holds the lock of the
 * board.
 */
export async function endOfColumn(
  tx: Prisma.TransactionClient,
  columnId: string,
  open: boolean,
): Promise<number> {
  if (open) {
    const [found] = await tx.$queryRaw<{ place: number | null }[]>`
      WITH cards AS (
        SELECT position, done FROM tasks
        WHERE column_id = ${columnId}::uuid AND deleted_at IS NULL AND archived_at IS NULL
        UNION ALL
        SELECT p.position, t.done FROM task_placements p JOIN tasks t ON t.id = p.task_id
        WHERE p.column_id = ${columnId}::uuid AND t.deleted_at IS NULL AND t.archived_at IS NULL
      )
      SELECT min(position)::int AS place FROM cards
      WHERE done AND position > (SELECT coalesce(max(position), -1) FROM cards WHERE NOT done)`;
    const place = found?.place ?? null;
    if (place !== null) {
      // Without touching "updated at": these tasks were not changed.
      await tx.$executeRaw`
        UPDATE tasks SET position = position + 1
        WHERE column_id = ${columnId}::uuid AND position >= ${place}`;
      await tx.$executeRaw`
        UPDATE task_placements SET position = position + 1
        WHERE column_id = ${columnId}::uuid AND position >= ${place}`;
      return place;
    }
  }
  const [own, placed] = await Promise.all([
    tx.task.aggregate({ where: { columnId }, _max: { position: true } }),
    tx.taskPlacement.aggregate({ where: { columnId }, _max: { position: true } }),
  ]);
  return Math.max(own._max.position ?? -1, placed._max.position ?? -1) + 1;
}

/** A task with the user's role at it (A17). */
interface LoadedTask {
  readonly task: TaskForDetails;
  /** The strongest role among the home project and the further active projects. */
  readonly role: ProjectRole;
  /** The role in the home project; "Nur lesen" at most while it is archived. */
  readonly homeRole: ProjectRole | null;
  /** The role the shares of the home project give, archived or not. */
  readonly homeGranted: ProjectRole | null;
  /** The further active projects the task stands in, whoever sees them. */
  readonly placedIn: readonly string[];
}

/** One value of an own field to write; null columns take it away (A15). */
interface FieldWrite {
  readonly fieldId: string;
  readonly columns: ReturnType<typeof columnsOf> | null;
}

async function writeFieldValues(
  tx: Prisma.TransactionClient,
  taskId: string,
  writes: readonly FieldWrite[],
): Promise<void> {
  for (const write of writes) {
    if (write.columns === null) {
      await tx.taskFieldValue.deleteMany({ where: { taskId, fieldId: write.fieldId } });
    } else {
      await tx.taskFieldValue.upsert({
        where: { taskId_fieldId: { taskId, fieldId: write.fieldId } },
        create: { taskId, fieldId: write.fieldId, ...write.columns },
        update: write.columns,
      });
    }
  }
}
