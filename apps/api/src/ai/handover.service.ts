import {
  AI_HANDOVER_TASKS,
  type AiHandover,
  aiHandoverAnswerSchema,
  type AiHandoverContext,
  type AiHandoverEntry,
  type aiHandoverRequestSchema,
  type ApplyHandoverRequest,
  dateInZone,
  DELETED_ACCOUNT_NAMES,
  dueDay,
  type HandedOver,
  hasProjectRole,
  type Language,
  languageOf,
  timeInZone,
  type UserSummary,
  type ViewTask,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";
import type { z } from "zod";

import { languageOfUser } from "../common/user-language.js";
import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { taskVisibleWhere } from "../projects/project-access.js";
import { ProjectsService } from "../projects/projects.service.js";
import { HistoryService } from "../tasks/history.service.js";
import { type Actor, forSummary, TasksService, toSummary } from "../tasks/tasks.service.js";
import { ViewsService } from "../views/views.service.js";
import type { AiCall } from "./ai-functions.service.js";
import { AiService } from "./ai.service.js";
import { AiSettingsService } from "./ai-settings.service.js";
import { HANDOVER_SCHEMA, HANDOVER_SYSTEM, handoverInput } from "./prompts/handover.js";

/** How long the AI may write a handover. */
const HANDOVER_TIMEOUT_MS = 120_000;

const HANDOVER_WORDS: Readonly<
  Record<Language, { readonly to: string; readonly state: string; readonly next: string }>
> = {
  de: { to: "Übergabe an", state: "Stand", next: "Nächster Schritt" },
  en: { to: "Handover to", state: "Status", next: "Next step" },
};

/** The comment "Übergeben" writes at each task: it names the deputy, who is told so. */
export function handoverComment(
  deputy: string,
  state: string,
  nextStep: string,
  language: Language,
): string {
  const words = HANDOVER_WORDS[language];
  return [
    `${words.to} @${deputy}.`,
    state ? `${words.state}: ${state}` : "",
    nextStep ? `${words.next}: ${nextStep}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * "Übergabe" (K16): the open tasks assigned to the user, written up for a deputy. The AI
 * writes where each task stands and what comes next; "Übergeben" puts a comment with that on
 * each chosen task and the deputy among the responsible people. The report is never stored.
 *
 * A task the deputy may not see goes neither to the AI nor into the report; a task of a
 * project where the AI is off goes into the report with its title only.
 */
@Injectable()
export class HandoverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly views: ViewsService,
    private readonly ai: AiService,
    private readonly settings: AiSettingsService,
    private readonly tasks: TasksService,
    private readonly notifications: NotificationsService,
    private readonly live: LiveEventsService,
    private readonly history: HistoryService,
  ) {}

  /**
   * Whom the user can hand over to: everybody who has a role in an active project of the user
   * (owner, a share, a team, or everybody for visibility "Team"), never the user. One query.
   */
  async people(userId: string): Promise<UserSummary[]> {
    const projects = await this.projects.list(userId);
    if (projects.length === 0) return [];
    const ids = projects.map((project) => project.id);
    const everybody = projects.some((project) => project.visibility === "TEAM");
    return this.prisma.user.findMany({
      where: {
        disabledAt: null,
        id: { not: userId },
        ...(everybody
          ? {}
          : {
              OR: [
                { ownedProjects: { some: { id: { in: ids } } } },
                { projectShares: { some: { projectId: { in: ids } } } },
                {
                  teams: {
                    some: { team: { projectShares: { some: { projectId: { in: ids } } } } },
                  },
                },
              ],
            }),
      },
      select: { id: true, name: true, initials: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
  }

  /** @throws ApiError HANDOVER_DEPUTY when the user shares no project with this person */
  private async deputy(userId: string, deputyId: string): Promise<UserSummary> {
    const found = (await this.people(userId)).find((person) => person.id === deputyId);
    if (!found) {
      throw new ApiError(400, "HANDOVER_DEPUTY", "The user shares no project with this person");
    }
    return found;
  }

  /**
   * K16: the report for the deputy. Streams, ahead of the answer, which tasks it is about.
   * Nothing is changed by this call.
   *
   * @throws ApiError HANDOVER_DEPUTY, or HANDOVER_NOTHING when no open task is assigned to
   *   the user: the model is not asked then, and no call is counted
   */
  async propose(
    call: AiCall,
    request: z.output<typeof aiHandoverRequestSchema>,
    onContext: (context: AiHandoverContext) => void,
    now = new Date(),
  ): Promise<{ result: AiHandover; remainingToday: number }> {
    const deputy = await this.deputy(call.user.id, request.deputyId);
    const rows = await this.prisma.task.findMany({
      where: {
        done: false,
        deletedAt: null,
        archivedAt: null,
        assignees: { some: { userId: call.user.id } },
        // Also through a further project the task stands in (A17).
        ...this.projects.taskActiveWhere(call.user.id),
      },
      include: {
        ...forSummary,
        project: { select: { customer: true, aiEnabled: true, name: true } },
        comments: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 1,
          select: { body: true, author: { select: { name: true } } },
        },
      },
      // The most urgent first: the earliest due date, then the higher priority.
      orderBy: [
        { dueDate: { sort: "asc", nulls: "last" } },
        { dueAt: { sort: "asc", nulls: "first" } },
        { priority: "desc" },
        { createdAt: "asc" },
        { id: "asc" },
      ],
    });
    if (rows.length === 0) {
      throw new ApiError(409, "HANDOVER_NOTHING", "No open task is assigned to the user");
    }
    // What the deputy may see, task by task: through its project or a further one (A17).
    const seenTasks = new Set(
      (
        await this.prisma.task.findMany({
          where: {
            id: { in: rows.map((row) => row.id) },
            // Like the people of a task: through its own project, archived or not, or an
            // active further one (A17). Nothing else tells the archive of a project apart.
            ...taskVisibleWhere(deputy.id),
          },
          select: { id: true },
        })
      ).map((task) => task.id),
    );
    const actor = { id: call.user.id, timezone: call.user.timezone };
    const views = new Map(
      (await this.views.withProjects(actor, rows.map(toSummary))).map((task) => [task.id, task]),
    );
    // Only what the user may change can be handed over: a task to read only stays out.
    const pairs = rows.flatMap((row) => {
      const view = views.get(row.id);
      return view && hasProjectRole(view.role, "EDIT") ? [{ row, view }] : [];
    });
    if (pairs.length === 0) {
      throw new ApiError(409, "HANDOVER_NOTHING", "No open task of the user can be handed over");
    }
    const forAi = pairs
      .filter(({ row }) => seenTasks.has(row.id) && row.project.aiEnabled)
      .slice(0, AI_HANDOVER_TASKS);
    const tasks = forAi.map(({ view }) => view);
    const titleOnly = pairs
      .filter(({ row }) => seenTasks.has(row.id) && !row.project.aiEnabled)
      .slice(0, AI_HANDOVER_TASKS)
      .map(({ view }) => view);
    const noAccess = pairs
      .filter(({ row }) => !seenTasks.has(row.id))
      .slice(0, AI_HANDOVER_TASKS)
      .map(({ view }) => view);
    onContext({ deputy, tasks, titleOnly, noAccess });
    const empty = (task: ViewTask): AiHandoverEntry => ({ task, state: "", nextStep: "" });

    if (forAi.length === 0) {
      // Nothing for the model: no call, but the AI must be on for the function at all.
      const status = await this.settings.status(call.user, null, now);
      if (status.blockedBy === "OFF") {
        throw new ApiError(403, "AI_OFF", "The AI is switched off");
      }
      // The context goes ahead of the first piece of the answer: here an empty one.
      call.onDelta("");
      return {
        result: { deputy, summary: "", entries: [], titleOnly: titleOnly.map(empty) },
        remainingToday: status.remainingToday,
      };
    }

    const timezone = call.user.timezone;
    let offered: ReadonlySet<number> = new Set();
    const done = await this.ai.run({
      fn: "HANDOVER",
      user: call.user,
      // Across projects: each task comes from a project that allows the AI.
      projectId: null,
      system: HANDOVER_SYSTEM,
      input: (maxChars) => {
        const input = handoverInput(
          {
            today: dateInZone(now, timezone),
            deputy: deputy.name,
            from: request.from,
            until: request.until,
            tasks: forAi.map(({ row, view }, index) => ({
              nr: index + 1,
              title: row.title,
              // The project the user sees the task in: never one they do not know (A17).
              project: view.projectName,
              // The customer as the user sees it: that of the project the task stands in for them.
              customer: view.customer?.name ?? null,
              priority: row.priority,
              dueDay: dueDay(view, timezone),
              deadline: view.deadline ?? null,
              dueTime: view.dueAt === null ? null : timeInZone(new Date(view.dueAt), timezone),
              lastComment: row.comments[0]
                ? {
                    author:
                      row.comments[0].author?.name ??
                      DELETED_ACCOUNT_NAMES[languageOf(call.user.language)],
                    body: row.comments[0].body,
                  }
                : null,
            })),
          },
          maxChars,
        );
        offered = input.offered;
        return input.text;
      },
      answer: aiHandoverAnswerSchema,
      jsonSchema: HANDOVER_SCHEMA,
      effort: "medium",
      maxOutputTokens: 12000,
      timeoutMs: HANDOVER_TIMEOUT_MS,
      signal: call.signal,
      onDelta: call.onDelta,
    });
    // Each task once, and only one the model was given: whatever else it wrote is dropped.
    const written = new Map<number, { stand: string; naechsterSchritt: string }>();
    for (const entry of done.result.aufgaben) {
      if (offered.has(entry.aufgabe) && !written.has(entry.aufgabe)) {
        written.set(entry.aufgabe, entry);
      }
    }
    const entries = tasks.map((task, index) => {
      const text = written.get(index + 1);
      return text ? { task, state: text.stand, nextStep: text.naechsterSchritt } : empty(task);
    });
    return {
      result: {
        deputy,
        summary: done.result.zusammenfassung,
        entries,
        titleOnly: titleOnly.map(empty),
      },
      remainingToday: done.remainingToday,
    };
  }

  /**
   * "Übergeben" (K16): for each chosen task a comment with state and next step that names the
   * deputy, and the deputy among the responsible people. The rights are checked for every
   * task before anything is written: the user may change it, the deputy may see it.
   *
   * @throws ApiError HANDOVER_DEPUTY when the user shares no project with the deputy or the
   *   deputy may not see one of the tasks; NOT_FOUND / FORBIDDEN for the user's rights
   */
  async apply(actor: Actor, request: ApplyHandoverRequest): Promise<HandedOver> {
    const deputy = await this.deputy(actor.id, request.deputyId);
    // The chosen tasks by project, for the live events (D6).
    const tasksOf = new Map<string, string[]>();
    for (const entry of request.tasks) {
      const { projectId } = await this.tasks.requireAccess(actor.id, entry.taskId, "EDIT");
      tasksOf.set(projectId, [...(tasksOf.get(projectId) ?? []), entry.taskId]);
      // The deputy sees the task through its own project or a further one (A17).
      const deputySees =
        (await this.prisma.task.count({
          where: { id: entry.taskId, ...taskVisibleWhere(deputy.id) },
        })) > 0;
      if (!deputySees) {
        throw new ApiError(400, "HANDOVER_DEPUTY", "The deputy may not see one of the tasks");
      }
    }
    // One transaction: all tasks are handed over, or none. It hands back whom it told.
    const language = await languageOfUser(this.prisma, actor.id);
    const told = await this.prisma.$transaction(async (tx) => {
      const notified = new Set<string>();
      for (const entry of request.tasks) {
        const task = await tx.task.findUniqueOrThrow({
          where: { id: entry.taskId },
          select: {
            title: true,
            creatorId: true,
            projectId: true,
            assignees: { select: { userId: true } },
            watchers: { select: { userId: true } },
          },
        });
        const responsible = task.assignees.map((assignee) => assignee.userId);
        if (!responsible.includes(deputy.id)) {
          // Added, not the list rewritten: somebody assigned at the same moment stays.
          await tx.taskAssignee.createMany({
            data: [{ taskId: entry.taskId, userId: deputy.id }],
            skipDuplicates: true,
          });
          const assigned = await this.notifications.notify(tx, {
            type: "ASSIGNED",
            recipients: [deputy.id],
            actorId: actor.id,
            taskId: entry.taskId,
            title: task.title,
          });
          for (const id of assigned) notified.add(id);
        }
        await tx.comment.create({
          data: {
            taskId: entry.taskId,
            authorId: actor.id,
            body: handoverComment(deputy.name, entry.state, entry.nextStep, language),
            mentions: { create: [{ userId: deputy.id, name: deputy.name }] },
          },
        });
        // As for every comment (spec 7): the deputy is told they were named; the
        // creator and the responsible people that there is a new comment.
        const named = new Set(
          await this.notifications.notify(tx, {
            type: "MENTIONED",
            recipients: [deputy.id],
            actorId: actor.id,
            taskId: entry.taskId,
            title: task.title,
          }),
        );
        const commented = await this.notifications.notify(tx, {
          type: "COMMENT",
          // As for every comment: also who watches the task (D7).
          recipients: [
            task.creatorId,
            ...responsible,
            ...task.watchers.map((watcher) => watcher.userId),
          ].filter((person) => person === null || !named.has(person)),
          actorId: actor.id,
          taskId: entry.taskId,
          title: task.title,
        });
        for (const id of [...named, ...commented]) notified.add(id);
        await tx.task.update({ where: { id: entry.taskId }, data: { updatedAt: new Date() } });
        // The history (A12): handed over to the deputy, with a comment.
        await this.history.record(tx, [
          {
            taskId: entry.taskId,
            projectId: task.projectId,
            actorId: actor.id,
            kind: "HANDED_OVER",
            after: { id: deputy.id, name: deputy.name },
          },
          {
            taskId: entry.taskId,
            projectId: task.projectId,
            actorId: actor.id,
            kind: "COMMENT_ADDED",
          },
        ]);
      }
      return notified;
    });
    // Only once the transaction has committed (D6): the boards of the projects, and the bells.
    for (const [projectId, taskIds] of tasksOf) this.live.project(projectId, taskIds);
    this.live.notifications(told);
    return { deputy, count: request.tasks.length };
  }
}
