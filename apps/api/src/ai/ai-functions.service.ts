import {
  AI_BOARD_DONE_TASKS,
  AI_BOARD_OPEN_TASKS,
  AI_DAY_PLAN_TASKS,
  type AiDayPlan,
  aiDayPlanAnswerSchema,
  type AiDayPlanContext,
  type AiElaborationResult,
  aiElaborationSchema,
  aiElaborationWithWebSchema,
  type AiExtend,
  aiExtendAnswerSchema,
  type AiExtendRequest,
  type AiMerge,
  aiMergeSchema,
  type AiProjectDraft,
  aiProjectDraftSchema,
  type AiProjectRequest,
  type AiProjectStatus,
  aiProjectStatusSchema,
  type AiRefine,
  type AiRisk,
  aiRiskSchema,
  type AiShred,
  aiShredSchema,
  type AiSummary,
  aiSummarySchema,
  type AiTaskDrafts,
  type AiTaskDraftsAnswer,
  aiTaskDraftsAnswerSchema,
  type AiTasksFromTextRequest,
  dateInZone,
  DELETED_ACCOUNT_NAMES,
  dueDay,
  firstSentences,
  isCalendarDate,
  languageOf,
  timeInZone,
  type ViewTask,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { ProjectsService } from "../projects/projects.service.js";
import { MergeService } from "../tasks/merge.service.js";
import { forSummary, TasksService, toSummary } from "../tasks/tasks.service.js";
import { ViewsService } from "../views/views.service.js";
import { AiService } from "./ai.service.js";
import {
  type BoardData,
  EXTEND_SCHEMA,
  EXTEND_SYSTEM,
  extendInput,
  PROJECT_STATUS_SCHEMA,
  PROJECT_STATUS_SYSTEM,
  projectStatusInput,
} from "./prompts/board.js";
import { DAY_PLAN_SCHEMA, dayPlanInput, dayPlanSystem } from "./prompts/day-plan.js";
import {
  ELABORATE_SCHEMA,
  ELABORATE_SYSTEM,
  ELABORATE_WEB_SCHEMA,
  ELABORATE_WEB_SYSTEM,
  elaborateInput,
} from "./prompts/elaborate.js";
import { usedSources } from "./sources.js";
import { MERGE_SCHEMA, MERGE_SYSTEM, mergeInput, type MergePart } from "./prompts/merge.js";
import { PROJECT_SCHEMA, PROJECT_SYSTEM, projectInput, tidyDraft } from "./prompts/project.js";
import { RISK_SCHEMA, RISK_SYSTEM, riskInput } from "./prompts/risk.js";
import { SHRED_SCHEMA, SHRED_SYSTEM, shredInput } from "./prompts/shred.js";
import { SUMMARY_SCHEMA, SUMMARY_SYSTEM, summaryInput } from "./prompts/summary.js";
import { AiSettingsService } from "./ai-settings.service.js";
import { imageTypeOf } from "./image.js";
import {
  TASKS_FROM_SCHEMA,
  TASKS_IMAGE_SYSTEM,
  TASKS_TEXT_SYSTEM,
  tasksFromInput,
} from "./prompts/tasks-from.js";

/**
 * How long the model may take per function, in milliseconds. After that the call is ended
 * and filed as "Zeitüberschreitung" (spec 6.2). Tests shorten a time to see that.
 */
export const AI_TIMEOUTS_MS = {
  SUMMARY: 60_000,
  ELABORATE: 120_000,
  ELABORATE_WEB: 240_000,
  DAY_PLAN: 60_000,
  PROJECT: 180_000,
  SHRED: 60_000,
  RISK: 90_000,
  TASKS_TEXT: 90_000,
  TASKS_IMAGE: 120_000,
  MERGE: 120_000,
  PROJECT_EXTEND: 120_000,
  PROJECT_STATUS: 90_000,
};

/** What every function call gets from the request: who asks, and where the answer goes. */
export interface AiCall {
  readonly user: { readonly id: string; readonly timezone: string; readonly language: string };
  readonly signal: AbortSignal;
  readonly onDelta: (text: string) => void;
  /** "Nachschärfen" (K9): a wish and the earlier suggestion. */
  readonly refine?: AiRefine | undefined;
}

/**
 * The AI functions (spec 6.3). Each one checks what the user may see, collects the
 * texts the model gets, and returns a suggestion. None of them changes anything: what is
 * taken over is decided by the user afterwards (K5).
 */
@Injectable()
export class AiFunctionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly views: ViewsService,
    private readonly ai: AiService,
    private readonly settings: AiSettingsService,
    private readonly merges: MergeService,
  ) {}

  /**
   * K3: sums up the description and the comments of a task the user can see. Attachments
   * never go to the model.
   */
  async summarize(
    call: AiCall,
    taskId: string,
  ): Promise<{ result: AiSummary; remainingToday: number }> {
    const { projectId } = await this.tasks.requireAccess(call.user.id, taskId, "READ");
    const task = await this.prisma.task.findUniqueOrThrow({
      where: { id: taskId },
      select: {
        title: true,
        description: true,
        comments: {
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: { body: true, createdAt: true, author: { select: { name: true } } },
        },
      },
    });
    return this.ai.run({
      ...(call.refine ? { refine: call.refine } : {}),
      fn: "SUMMARY",
      user: call.user,
      projectId,
      system: SUMMARY_SYSTEM,
      input: (maxChars) =>
        summaryInput(
          {
            title: task.title,
            description: task.description,
            comments: task.comments.map((comment) => ({
              author: comment.author?.name ?? DELETED_ACCOUNT_NAMES[languageOf(call.user.language)],
              at: comment.createdAt,
              body: comment.body,
            })),
          },
          maxChars,
        ),
      answer: aiSummarySchema,
      jsonSchema: SUMMARY_SCHEMA,
      effort: "low",
      maxOutputTokens: 4000,
      timeoutMs: AI_TIMEOUTS_MS.SUMMARY,
      signal: call.signal,
      onDelta: call.onDelta,
    });
  }

  /**
   * The project of a task as the user sees it (A17), with the customer that applies there: its
   * own project, or for somebody who does not see that one the first further project they see.
   * Never one they do not know. (The switch of the AI stays that of the own project: it keeps
   * the texts of its tasks in.)
   */
  private async projectFor(
    userId: string,
    taskId: string,
  ): Promise<{ readonly name: string; readonly customer: string | null }> {
    const task = await this.prisma.task.findUniqueOrThrow({
      where: { id: taskId },
      select: {
        projectId: true,
        customer: { select: { name: true } },
        project: { select: { name: true, customer: { select: { name: true } } } },
      },
    });
    if ((await this.projects.roleOf(userId, task.projectId)) !== null) {
      return {
        name: task.project.name,
        customer: task.customer?.name ?? task.project.customer?.name ?? null,
      };
    }
    const place = (await this.projects.placementsSeen(userId, [taskId])).get(taskId)?.[0];
    return {
      name: place?.info.name ?? "",
      customer: task.customer?.name ?? place?.customer?.name ?? null,
    };
  }

  /**
   * K1: works out a task into steps, prerequisites, risks, a fallback plan and a rough
   * effort. For people who may change the task: only they can take the suggestion over.
   */
  async elaborate(
    call: AiCall,
    taskId: string,
    web: { onSearch: (query: string) => void } | null = null,
  ): Promise<{ result: AiElaborationResult; remainingToday: number }> {
    const { projectId } = await this.tasks.requireAccess(call.user.id, taskId, "EDIT");
    const task = await this.prisma.task.findUniqueOrThrow({
      where: { id: taskId },
      select: {
        title: true,
        description: true,
        subtasks: {
          orderBy: [{ position: "asc" }, { id: "asc" }],
          select: { title: true, done: true },
        },
        labels: { select: { label: { select: { name: true } } } },
        customer: { select: { name: true } },
        project: { select: { id: true, name: true, customer: { select: { name: true } } } },
      },
    });
    const seen = await this.projectFor(call.user.id, taskId);
    const common = {
      ...(call.refine ? { refine: call.refine } : {}),
      fn: "ELABORATE",
      user: call.user,
      projectId,
      input: (maxChars: number) =>
        elaborateInput(
          {
            title: task.title,
            description: task.description,
            subtasks: task.subtasks,
            labels: task.labels.map((entry) => entry.label.name),
            // What the AI does not know cannot end up in a search: with the web search on,
            // it is not told the names of the project and the customer (K10).
            project: web ? "" : seen.name,
            // The customer of the task, or the one it has from its project as the user sees it.
            customer: web ? null : seen.customer,
          },
          maxChars,
        ),
      effort: "medium",
      signal: call.signal,
      onDelta: call.onDelta,
    } as const;
    if (!web) {
      return this.ai.run({
        ...common,
        system: ELABORATE_SYSTEM,
        answer: aiElaborationSchema,
        jsonSchema: ELABORATE_SCHEMA,
        maxOutputTokens: 8000,
        timeoutMs: AI_TIMEOUTS_MS.ELABORATE,
      });
    }
    const { result, remainingToday, found } = await this.ai.run({
      ...common,
      web: true,
      onSearch: web.onSearch,
      system: ELABORATE_WEB_SYSTEM,
      answer: aiElaborationWithWebSchema,
      jsonSchema: ELABORATE_WEB_SCHEMA,
      // Searching takes words and time as well.
      maxOutputTokens: 12_000,
      timeoutMs: AI_TIMEOUTS_MS.ELABORATE_WEB,
    });
    return {
      result: { ...result, quellen: usedSources(result.quellen, found ?? []) },
      remainingToday,
    };
  }

  /**
   * K11: breaks a task down into small steps with minutes. For people who may change the
   * task: only they can take the steps over as checklist items.
   */
  async shred(call: AiCall, taskId: string): Promise<{ result: AiShred; remainingToday: number }> {
    const { projectId } = await this.tasks.requireAccess(call.user.id, taskId, "EDIT");
    const task = await this.prisma.task.findUniqueOrThrow({
      where: { id: taskId },
      select: {
        title: true,
        description: true,
        subtasks: {
          orderBy: [{ position: "asc" }, { id: "asc" }],
          select: { title: true, done: true },
        },
        customer: { select: { name: true } },
        project: { select: { id: true, name: true, customer: { select: { name: true } } } },
      },
    });
    const seen = await this.projectFor(call.user.id, taskId);
    return this.ai.run({
      ...(call.refine ? { refine: call.refine } : {}),
      fn: "SHRED",
      user: call.user,
      projectId,
      system: SHRED_SYSTEM,
      input: (maxChars) =>
        shredInput(
          {
            title: task.title,
            description: task.description,
            subtasks: task.subtasks,
            project: seen.name,
            customer: seen.customer,
          },
          maxChars,
        ),
      answer: aiShredSchema,
      jsonSchema: SHRED_SCHEMA,
      effort: "low",
      maxOutputTokens: 4000,
      timeoutMs: AI_TIMEOUTS_MS.SHRED,
      signal: call.signal,
      onDelta: call.onDelta,
    });
  }

  /**
   * K15: looks for two or three stumbling blocks of a task, each with a reason and a
   * proposal. For people who may change the task: a hint becomes a checklist item or a
   * comment only when they say so.
   */
  async risk(call: AiCall, taskId: string): Promise<{ result: AiRisk; remainingToday: number }> {
    const { projectId } = await this.tasks.requireAccess(call.user.id, taskId, "EDIT");
    const task = await this.prisma.task.findUniqueOrThrow({
      where: { id: taskId },
      select: {
        title: true,
        description: true,
        dueDate: true,
        dueAt: true,
        subtasks: {
          orderBy: [{ position: "asc" }, { id: "asc" }],
          select: { title: true, done: true },
        },
        customer: { select: { name: true } },
        project: { select: { customer: { select: { name: true } } } },
      },
    });
    const seen = await this.projectFor(call.user.id, taskId);
    // The due date as the user reads it, on their own clocks.
    const due =
      task.dueAt !== null
        ? `${dateInZone(task.dueAt, call.user.timezone)} ${timeInZone(task.dueAt, call.user.timezone)}`
        : task.dueDate === null
          ? null
          : task.dueDate.toISOString().slice(0, 10);
    return this.ai.run({
      ...(call.refine ? { refine: call.refine } : {}),
      fn: "RISK",
      user: call.user,
      projectId,
      system: RISK_SYSTEM,
      input: (maxChars) =>
        riskInput(
          {
            title: task.title,
            description: task.description,
            due,
            customer: seen.customer,
            subtasks: task.subtasks,
          },
          maxChars,
        ),
      answer: aiRiskSchema,
      jsonSchema: RISK_SCHEMA,
      effort: "medium",
      maxOutputTokens: 4000,
      timeoutMs: AI_TIMEOUTS_MS.RISK,
      signal: call.signal,
      onDelta: call.onDelta,
    });
  }

  /**
   * K12: finds the tasks in a text: an e-mail, notes of a meeting, a list. The model gets
   * the text, today's date and the time zone, never the list of customers. Nothing is
   * created by this call.
   */
  async tasksFromText(
    call: AiCall,
    request: AiTasksFromTextRequest,
    now = new Date(),
  ): Promise<{ result: AiTaskDrafts; remainingToday: number }> {
    const projectId = await this.draftTarget(call.user.id, request.projectId);
    const today = dateInZone(now, call.user.timezone);
    const done = await this.ai.run({
      ...(call.refine ? { refine: call.refine } : {}),
      fn: "TASKS_TEXT",
      user: call.user,
      projectId,
      system: TASKS_TEXT_SYSTEM,
      input: (maxChars) =>
        tasksFromInput({ today, timezone: call.user.timezone, text: request.text }, maxChars),
      answer: aiTaskDraftsAnswerSchema,
      jsonSchema: TASKS_FROM_SCHEMA,
      effort: "low",
      maxOutputTokens: 8000,
      timeoutMs: AI_TIMEOUTS_MS.TASKS_TEXT,
      signal: call.signal,
      onDelta: call.onDelta,
    });
    return { ...done, result: await this.finishDrafts(done.result, today) };
  }

  /**
   * K13: finds the tasks in a picture: a whiteboard, a note, a screenshot. Only while the
   * admin allows pictures to the AI. The picture is read into memory only: it is not stored,
   * becomes no attachment and is not written to the log. Nothing is created by this call.
   *
   * @param read reads the picture from the request, once the gate is passed
   * @throws ApiError AI_IMAGES_OFF without the admin's switch, FILE_TYPE_NOT_ALLOWED for
   *   anything but PNG, JPEG or WebP (by its bytes), FILE_TOO_LARGE above 5 MB
   */
  async tasksFromImage(
    call: AiCall,
    projectId: string | null,
    read: () => Promise<Buffer>,
    now = new Date(),
  ): Promise<{ result: AiTaskDrafts; remainingToday: number }> {
    if (!(await this.settings.stored()).allowImages) {
      throw new ApiError(403, "AI_IMAGES_OFF", "Images to the AI are switched off");
    }
    const target = await this.draftTarget(call.user.id, projectId);
    const image = await read();
    const mediaType = imageTypeOf(image);
    if (mediaType === null) {
      throw new ApiError(415, "FILE_TYPE_NOT_ALLOWED", "Only PNG, JPEG or WebP");
    }
    const today = dateInZone(now, call.user.timezone);
    const done = await this.ai.run({
      fn: "TASKS_IMAGE",
      user: call.user,
      projectId: target,
      system: TASKS_IMAGE_SYSTEM,
      input: (maxChars) =>
        tasksFromInput({ today, timezone: call.user.timezone, text: "" }, maxChars),
      image: { mediaType, data: image.toString("base64") },
      answer: aiTaskDraftsAnswerSchema,
      jsonSchema: TASKS_FROM_SCHEMA,
      effort: "low",
      maxOutputTokens: 8000,
      timeoutMs: AI_TIMEOUTS_MS.TASKS_IMAGE,
      signal: call.signal,
      onDelta: call.onDelta,
    });
    return { ...done, result: await this.finishDrafts(done.result, today) };
  }

  /**
   * K14: proposes one task out of two: the target and the source that goes into it. The
   * rules of the merge are checked first; the AI must be allowed in both projects. Nothing
   * is changed by this call.
   */
  async merge(
    call: AiCall,
    targetId: string,
    sourceId: string,
  ): Promise<{ result: AiMerge; remainingToday: number }> {
    const checked = await this.merges.check(call.user.id, targetId, sourceId);
    // The gate looks at the target's project; the source's switch counts as well. With the
    // AI off for the installation the gate says so first.
    if (!checked.sourceAiEnabled && (await this.settings.stored()).enabled) {
      throw new ApiError(403, "AI_PROJECT_OFF", "The AI is switched off for this project");
    }
    const load = async (id: string): Promise<MergePart> => {
      const task = await this.prisma.task.findUniqueOrThrow({
        where: { id },
        select: {
          title: true,
          description: true,
          subtasks: {
            orderBy: [{ position: "asc" }, { id: "asc" }],
            select: { title: true, done: true },
          },
          comments: {
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: { body: true, author: { select: { name: true } } },
          },
        },
      });
      return {
        title: task.title,
        description: task.description,
        subtasks: task.subtasks,
        comments: task.comments.map((comment) => ({
          author: comment.author?.name ?? DELETED_ACCOUNT_NAMES[languageOf(call.user.language)],
          body: comment.body,
        })),
      };
    };
    const target = await load(targetId);
    const source = await load(sourceId);
    const done = await this.ai.run({
      ...(call.refine ? { refine: call.refine } : {}),
      fn: "MERGE",
      user: call.user,
      projectId: checked.targetProjectId,
      system: MERGE_SYSTEM,
      input: (maxChars) => mergeInput(target, source, maxChars),
      answer: aiMergeSchema,
      jsonSchema: MERGE_SCHEMA,
      effort: "medium",
      maxOutputTokens: 12000,
      timeoutMs: AI_TIMEOUTS_MS.MERGE,
      signal: call.signal,
      onDelta: call.onDelta,
    });
    // What was done in one of the two stays done, whatever the model wrote.
    const doneBefore = new Set(
      [...target.subtasks, ...source.subtasks]
        .filter((subtask) => subtask.done)
        .map((subtask) => subtask.title.trim().toLowerCase()),
    );
    return {
      ...done,
      result: {
        ...done.result,
        unteraufgaben: done.result.unteraufgaben.map((subtask) => ({
          ...subtask,
          erledigt: subtask.erledigt || doneBefore.has(subtask.titel.trim().toLowerCase()),
        })),
      },
    };
  }

  /**
   * Where found tasks would go (K12, K13): null for the inbox, where only the switch of the
   * installation counts; otherwise a project or list the user may add to, whose own switch
   * counts as well.
   *
   * @returns the project for the gate of the AI, or null for the inbox
   */
  private async draftTarget(userId: string, projectId: string | null): Promise<string | null> {
    if (projectId === null) return null;
    await this.projects.requireRole(userId, projectId, "EDIT");
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { kind: true },
    });
    return project.kind === "INBOX" ? null : projectId;
  }

  /**
   * Makes the answer of the model fit for the app: the customer is looked up by its name in
   * the list of active customers (without regard to case; no match leaves it empty), and a
   * due date that is no date or lies in the past is dropped.
   */
  private async finishDrafts(answer: AiTaskDraftsAnswer, today: string): Promise<AiTaskDrafts> {
    const customers = await this.prisma.customer.findMany({
      where: { status: "ACTIVE" },
      select: { id: true, name: true },
    });
    const byName = new Map(
      customers.map((customer) => [customer.name.trim().toLowerCase(), customer]),
    );
    return {
      aufgaben: answer.aufgaben.map((task) => {
        const customer =
          task.kunde === null ? undefined : byName.get(task.kunde.trim().toLowerCase());
        const due =
          task.faellig !== null && isCalendarDate(task.faellig) && task.faellig >= today
            ? task.faellig
            : null;
        return {
          titel: task.titel,
          beschreibung: task.beschreibung,
          kunde: customer ? { id: customer.id, name: customer.name } : null,
          faellig: due,
          prioritaet: task.prioritaet,
        };
      }),
    };
  }

  /**
   * K2: drafts a project from a short description: columns, tasks with dates and checklist
   * items, milestones. Nothing is created by this call; the user edits the draft and creates
   * the project from it.
   *
   * @throws ApiError INVALID_INPUT when the target date lies in the past
   */
  async project(
    call: AiCall,
    request: AiProjectRequest,
    now = new Date(),
  ): Promise<{ result: AiProjectDraft; remainingToday: number }> {
    const today = dateInZone(now, call.user.timezone);
    if (request.targetDate !== null && request.targetDate < today) {
      throw new ApiError(400, "INVALID_INPUT", "The target date lies in the past");
    }
    let customer: string | null = null;
    if (request.customerId !== null) {
      await this.projects.requireActiveCustomer(request.customerId);
      customer = (
        await this.prisma.customer.findUniqueOrThrow({
          where: { id: request.customerId },
          select: { name: true },
        })
      ).name;
    }
    const done = await this.ai.run({
      ...(call.refine ? { refine: call.refine } : {}),
      fn: "PROJECT",
      user: call.user,
      // The project does not exist yet.
      projectId: null,
      system: PROJECT_SYSTEM,
      input: (maxChars) =>
        projectInput(
          { today, description: request.description, customer, targetDate: request.targetDate },
          maxChars,
        ),
      answer: aiProjectDraftSchema,
      jsonSchema: PROJECT_SCHEMA,
      effort: "medium",
      maxOutputTokens: 16_000,
      timeoutMs: AI_TIMEOUTS_MS.PROJECT,
      signal: call.signal,
      onDelta: call.onDelta,
    });
    return { result: tidyDraft(done.result), remainingToday: done.remainingToday };
  }

  /**
   * K18: proposes further tasks for a project or list the user may edit. The model gets the
   * columns and the tasks of the project and names a column for each proposal; one that is no
   * open column becomes the first open one. Nothing is created by this call.
   */
  async extend(
    call: AiCall,
    projectId: string,
    request: AiExtendRequest,
    now = new Date(),
  ): Promise<{ result: AiExtend; remainingToday: number }> {
    await this.projects.requireRole(call.user.id, projectId, "EDIT");
    const { data, open } = await this.boardData(call, projectId, now);
    const done = await this.ai.run({
      ...(call.refine ? { refine: call.refine } : {}),
      fn: "PROJECT_EXTEND",
      user: call.user,
      projectId,
      system: EXTEND_SYSTEM,
      input: (maxChars) => extendInput(data, request.wish, maxChars),
      answer: aiExtendAnswerSchema,
      jsonSchema: EXTEND_SCHEMA,
      effort: "medium",
      maxOutputTokens: 8000,
      timeoutMs: AI_TIMEOUTS_MS.PROJECT_EXTEND,
      signal: call.signal,
      onDelta: call.onDelta,
    });
    const byName = new Map(open.map((column) => [column.name.trim().toLowerCase(), column.id]));
    return {
      ...done,
      result: {
        aufgaben: done.result.aufgaben.map(({ spalte, ...task }) => ({
          ...task,
          spalteId: byName.get(spalte.toLowerCase()) ?? open[0]?.id ?? "",
        })),
      },
    };
  }

  /** K19: reports how a project or list stands that the user can see. Nothing is changed. */
  async projectStatus(
    call: AiCall,
    projectId: string,
    now = new Date(),
  ): Promise<{ result: AiProjectStatus; remainingToday: number }> {
    await this.projects.requireRole(call.user.id, projectId, "READ");
    const { data } = await this.boardData(call, projectId, now);
    return this.ai.run({
      ...(call.refine ? { refine: call.refine } : {}),
      fn: "PROJECT_STATUS",
      user: call.user,
      projectId,
      system: PROJECT_STATUS_SYSTEM,
      input: (maxChars) => projectStatusInput(data, maxChars),
      answer: aiProjectStatusSchema,
      jsonSchema: PROJECT_STATUS_SCHEMA,
      effort: "low",
      maxOutputTokens: 4000,
      timeoutMs: AI_TIMEOUTS_MS.PROJECT_STATUS,
      signal: call.signal,
      onDelta: call.onDelta,
    });
  }

  /**
   * What the model reads of a project (K18, K19): names of the columns, and of its own tasks
   * title, column, due date, priority and progress. Cards of other projects that also stand
   * here (A17) stay out: their project may have the AI switched off. No description, no
   * comment and no name of a person goes along.
   */
  private async boardData(
    call: AiCall,
    projectId: string,
    now: Date,
  ): Promise<{ data: BoardData; open: { id: string; name: string }[] }> {
    const shown = { projectId, deletedAt: null, archivedAt: null };
    const select = {
      title: true,
      done: true,
      dueDate: true,
      dueAt: true,
      priority: true,
      milestone: true,
      updatedAt: true,
      column: { select: { name: true } },
      _count: { select: { assignees: true } },
    } as const;
    const [project, columns, openTasks, doneTasks, openCount, doneCount] = await Promise.all([
      this.prisma.project.findUniqueOrThrow({
        where: { id: projectId },
        select: { name: true, kind: true },
      }),
      this.prisma.column.findMany({
        where: { projectId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, name: true, isDone: true },
      }),
      this.prisma.task.findMany({
        where: { ...shown, done: false },
        orderBy: [{ column: { position: "asc" } }, { position: "asc" }, { id: "asc" }],
        take: AI_BOARD_OPEN_TASKS,
        select,
      }),
      this.prisma.task.findMany({
        where: { ...shown, done: true },
        orderBy: [{ doneAt: "desc" }, { id: "asc" }],
        take: AI_BOARD_DONE_TASKS,
        select,
      }),
      this.prisma.task.count({ where: { ...shown, done: false } }),
      this.prisma.task.count({ where: { ...shown, done: true } }),
    ]);
    const open = columns.filter((column) => !column.isDone);
    return {
      open,
      data: {
        today: dateInZone(now, call.user.timezone),
        name: project.name,
        list: project.kind !== "PROJECT",
        columns: open.map((column) => column.name),
        openCount,
        doneCount,
        tasks: [...openTasks, ...doneTasks].map((task) => ({
          title: task.title,
          column: task.column.name,
          done: task.done,
          due: dueDay(
            {
              dueDate: task.dueDate?.toISOString().slice(0, 10) ?? null,
              dueAt: task.dueAt?.toISOString() ?? null,
              done: task.done,
            },
            call.user.timezone,
          ),
          priority: task.priority,
          milestone: task.milestone,
          assigned: task._count.assignees > 0,
          idleDays: Math.max(
            0,
            Math.floor((now.getTime() - task.updatedAt.getTime()) / 86_400_000),
          ),
        })),
      },
    };
  }

  /**
   * K4: proposes which of the user's open tasks to do today, and in which order. The model
   * names tasks by a number; the answer comes back as the tasks themselves. Nothing is put
   * on "Mein Tag" by this call.
   *
   * @param onContext gets the tasks the model chooses from, for showing the answer while it
   *   is written
   * @throws ApiError AI_NOTHING_TO_PLAN when there is no open task to choose from: the model
   *   is not asked then, and no call is counted
   */
  async dayPlan(
    call: AiCall,
    onContext: (context: AiDayPlanContext) => void,
    now = new Date(),
  ): Promise<{ result: AiDayPlan; remainingToday: number }> {
    const { tasks, onList } = await this.planCandidates(call.user, now);
    if (tasks.length === 0) {
      throw new ApiError(409, "AI_NOTHING_TO_PLAN", "There are no open tasks to plan with");
    }
    onContext({ tasks });
    const timezone = call.user.timezone;
    // K17: the tone of the greeting, and the two numbers it names. Only numbers: no text of a
    // project that keeps the AI out goes to the model.
    const [{ aiTone }, counts] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({ where: { id: call.user.id }, select: { aiTone: true } }),
      this.views.counts({ id: call.user.id, timezone }, now),
    ]);
    // The numbers the model was given: after cutting to the limit that may be fewer.
    let offered: ReadonlySet<number> = new Set();
    const done = await this.ai.run({
      ...(call.refine ? { refine: call.refine } : {}),
      fn: "DAY_PLAN",
      user: call.user,
      // Across projects: each task comes from a project that allows the AI.
      projectId: null,
      system: dayPlanSystem(aiTone),
      input: (maxChars) => {
        const input = dayPlanInput(
          {
            today: dateInZone(now, timezone),
            tasks: tasks.map((task, index) => ({
              nr: index + 1,
              title: task.title,
              project: task.projectName,
              priority: task.priority,
              starred: task.starred,
              dueDay: dueDay(task, timezone),
              deadline: task.deadline ?? null,
              dueTime: task.dueAt === null ? null : timeInZone(new Date(task.dueAt), timezone),
              onList: onList.has(task.id),
            })),
            overdue: counts.overdue,
            inbox: counts.inbox,
          },
          maxChars,
        );
        offered = input.offered;
        return input.text;
      },
      answer: aiDayPlanAnswerSchema,
      jsonSchema: DAY_PLAN_SCHEMA,
      effort: "low",
      maxOutputTokens: 4000,
      timeoutMs: AI_TIMEOUTS_MS.DAY_PLAN,
      signal: call.signal,
      onDelta: call.onDelta,
    });
    // Each task once, and only one the model was given: whatever else it wrote is dropped.
    const taken = new Set<number>();
    const entries = done.result.reihenfolge.flatMap(({ aufgabe, begruendung }) => {
      const task = tasks[aufgabe - 1];
      if (!task || !offered.has(aufgabe) || taken.has(aufgabe)) return [];
      taken.add(aufgabe);
      return [{ task, reason: begruendung }];
    });
    return {
      result: { greeting: firstSentences(done.result.begruessung), entries },
      remainingToday: done.remainingToday,
    };
  }

  /**
   * The open tasks of the user a day plan is made of (spec 6.3), at most 50:
   *
   * - what stands on today's "Mein Tag", in the order of the list;
   * - then what is assigned to the user, and what lies in their own lists (the inbox and
   *   private projects they own) with nobody else responsible: earliest due date first, then
   *   the higher priority.
   *
   * Only tasks from projects that allow the AI: the switch of a project keeps its texts in.
   */
  private async planCandidates(
    user: AiCall["user"],
    now: Date,
  ): Promise<{ tasks: ViewTask[]; onList: ReadonlySet<string> }> {
    const open: Prisma.TaskWhereInput = {
      done: false,
      deletedAt: null,
      archivedAt: null,
      project: { AND: [this.projects.activeWhere(user.id), { aiEnabled: true }] },
    };
    const listed = await this.prisma.myDayEntry.findMany({
      where: {
        userId: user.id,
        day: new Date(`${dateInZone(now, user.timezone)}T00:00:00.000Z`),
        task: open,
      },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      take: AI_DAY_PLAN_TASKS,
      select: { task: { include: forSummary } },
    });
    const onList = new Set(listed.map((line) => line.task.id));
    const others = await this.prisma.task.findMany({
      where: {
        AND: [
          open,
          { id: { notIn: [...onList] } },
          {
            OR: [
              { assignees: { some: { userId: user.id } } },
              { assignees: { none: {} }, project: { ownerId: user.id, visibility: "PRIVATE" } },
            ],
          },
        ],
      },
      include: forSummary,
      orderBy: [
        { dueDate: { sort: "asc", nulls: "last" } },
        { priority: "desc" },
        { createdAt: "asc" },
        { id: "asc" },
      ],
      take: AI_DAY_PLAN_TASKS - listed.length,
    });
    const tasks = await this.views.withProjects(
      { id: user.id, timezone: user.timezone },
      [...listed.map((line) => line.task), ...others].map(toSummary),
    );
    return { tasks, onList };
  }
}
