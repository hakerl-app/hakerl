import type { Readable } from "node:stream";

import {
  BOARD_COLUMNS,
  COMMENT_MAX,
  cutText,
  dateInZone,
  IMPORT_MAX_BYTES,
  type ImportPerson,
  type ImportPlan,
  importPlanSchema,
  type ImportPreview,
  type ImportSource,
  languageOf,
  type ProjectInfo,
  type ProjectVisibility,
  zonedTimeToInstant,
} from "@hakerl/shared";
import { Inject, Injectable, Logger } from "@nestjs/common";

import { recordAudit } from "../audit/audit-entry.js";
import { ApiError } from "../common/api-error.js";
import type { ClientInfo } from "../common/client-info.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import type { User } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { WebhookEvents } from "../webhooks/webhook-events.js";
import { ImportRefused } from "./notes.js";
import { readPlanner } from "./planner.js";
import { readTrello } from "./trello.js";
import { readFirstSheet, XlsxError } from "./xlsx.js";

/** The column the import adds at the end; done tasks go there (C11). */
const day = (date: string) => new Date(`${date}T00:00:00.000Z`);
const personKey = (person: ImportPerson) =>
  person.email ? `mail:${person.email.toLowerCase()}` : `name:${(person.name ?? "").toLowerCase()}`;
const personName = (person: ImportPerson) => person.name ?? person.email ?? "";

/**
 * Import of a project (F3, spec 4.13): a Planner export or a Trello board becomes a new
 * project of the user, in one transaction, as the copy of a project does. The file is read in
 * memory and never stored. The import tells nobody: no notification, no message to Teams, no
 * mail; a task whose due date has already come is quiet for the daily check.
 */
@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);
  private readonly maxBytes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly live: LiveEventsService,
    private readonly webhooks: WebhookEvents,
    @Inject(ENV) env: Env,
  ) {
    // nginx in front takes as much as an attachment; more than that never arrives.
    this.maxBytes = Math.min(IMPORT_MAX_BYTES, env.ATTACHMENT_MAX_MB * 1024 * 1024);
  }

  private refused(reason: string, details: Record<string, number | string> = {}): ApiError {
    return new ApiError(
      reason === "TOO_LARGE" ? 413 : 400,
      "IMPORT_REFUSED",
      "The file cannot be imported",
      {
        reason,
        ...details,
      },
    );
  }

  /** The body of the request, at most the limit; it is read in memory and never stored. */
  async readBody(body: Readable, declaredLength: number | undefined): Promise<Buffer> {
    if (declaredLength !== undefined && declaredLength > this.maxBytes) {
      throw this.refused("TOO_LARGE", { maxBytes: this.maxBytes });
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of body) {
      const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
      size += piece.length;
      if (size > this.maxBytes) {
        body.destroy();
        throw this.refused("TOO_LARGE", { maxBytes: this.maxBytes });
      }
      chunks.push(piece);
    }
    if (size === 0) throw this.refused("FILE_UNREADABLE");
    return Buffer.concat(chunks);
  }

  /**
   * The plan a file holds, or a refusal with its reason. The readers keep to the limits of
   * Hakerl; the schema checks the plan once more before anything is shown or written.
   */
  plan(source: ImportSource, data: Buffer, fileName: string, user: User): ImportPlan {
    const checked = importPlanSchema.safeParse(this.read(source, data, fileName, user));
    if (!checked.success) {
      // Only where it failed, never what the file holds.
      const where = checked.error.issues.slice(0, 5).map((issue) => issue.path.join("."));
      this.logger.warn(`Import plan of ${source} failed the schema at ${where.join(", ")}`);
      throw this.refused("FILE_UNREADABLE");
    }
    return checked.data;
  }

  private read(source: ImportSource, data: Buffer, fileName: string, user: User): ImportPlan {
    const fallback = fileName.replace(/\.[^.]*$/, "").trim();
    try {
      if (source === "planner") return readPlanner(readFirstSheet(data), fallback);
      let json: unknown;
      try {
        json = JSON.parse(data.toString("utf8"));
      } catch {
        throw new ImportRefused("FILE_UNREADABLE");
      }
      return readTrello(json, user.timezone, languageOf(user.language));
    } catch (error) {
      if (error instanceof ImportRefused) throw this.refused(error.reason, error.details);
      if (error instanceof XlsxError) throw this.refused("FILE_UNREADABLE");
      throw error;
    }
  }

  /**
   * Finds the people of a plan among the active accounts: by address, else by the whole
   * name, and only when exactly one account has it.
   * @returns the user id for each person key, null when not found clearly
   */
  private async matchPeople(
    plan: ImportPlan,
  ): Promise<Map<string, { id: string; name: string } | null>> {
    const people = new Map<string, ImportPerson>();
    for (const task of plan.tasks)
      for (const person of task.people) people.set(personKey(person), person);
    const emails = [...people.values()].flatMap((person) => (person.email ? [person.email] : []));
    const names = [...people.values()].flatMap((person) =>
      !person.email && person.name ? [person.name] : [],
    );
    const users =
      people.size === 0
        ? []
        : await this.prisma.user.findMany({
            where: {
              disabledAt: null,
              OR: [
                { email: { in: emails, mode: "insensitive" } },
                { name: { in: names, mode: "insensitive" } },
              ],
            },
            select: { id: true, name: true, email: true },
          });
    const found = new Map<string, { id: string; name: string } | null>();
    for (const [key, person] of people) {
      const matches = users.filter((user) =>
        person.email
          ? user.email.toLowerCase() === person.email.toLowerCase()
          : user.name.toLowerCase() === (person.name ?? "").toLowerCase(),
      );
      const [only] = matches;
      found.set(key, matches.length === 1 && only ? { id: only.id, name: only.name } : null);
    }
    return found;
  }

  /** Who may be responsible in a new project of this visibility: the owner, or everybody. */
  private mayBeResponsible(owner: User, visibility: ProjectVisibility, userId: string): boolean {
    return visibility === "TEAM" || userId === owner.id;
  }

  async preview(
    user: User,
    plan: ImportPlan,
    visibility: ProjectVisibility,
  ): Promise<ImportPreview> {
    const labelNames = [
      ...new Map(
        plan.tasks
          .flatMap((task) => task.labels)
          .map((label) => [label.name.toLowerCase(), label.name]),
      ).values(),
    ];
    const existing = labelNames.length
      ? await this.prisma.label.findMany({
          where: { name: { in: labelNames, mode: "insensitive" } },
          select: { name: true },
        })
      : [];
    const known = new Set(existing.map((label) => label.name.toLowerCase()));
    const matched = await this.matchPeople(plan);
    const assigned = new Set<string>();
    const noAccess = new Set<string>();
    const unknown = new Set<string>();
    for (const task of plan.tasks) {
      for (const person of task.people) {
        const user_ = matched.get(personKey(person));
        if (!user_) unknown.add(personName(person));
        else if (this.mayBeResponsible(user, visibility, user_.id)) assigned.add(user_.name);
        else noAccess.add(user_.name);
      }
    }
    return {
      source: plan.source,
      name: plan.name,
      columns: plan.columns,
      counts: {
        tasks: plan.tasks.length,
        done: plan.tasks.filter((task) => task.done).length,
        subtasks: plan.tasks.reduce((sum, task) => sum + task.subtasks.length, 0),
        comments: plan.tasks.reduce((sum, task) => sum + task.comments.length, 0),
        links: plan.tasks.reduce((sum, task) => sum + task.links.length, 0),
      },
      labels: {
        reused: labelNames.filter((name) => known.has(name.toLowerCase())),
        created: labelNames.filter((name) => !known.has(name.toLowerCase())),
      },
      people: { assigned: [...assigned], noAccess: [...noAccess], unknown: [...unknown] },
      notes: plan.notes,
    };
  }

  /** Makes the new project. @returns it as the list of projects shows it */
  async run(
    user: User,
    plan: ImportPlan,
    name: string,
    visibility: ProjectVisibility,
    client: ClientInfo,
    now = new Date(),
  ): Promise<ProjectInfo> {
    const today = dateInZone(now, user.timezone);
    // Labels: found without regard to case, the missing ones made before the transaction.
    const wanted = new Map(
      plan.tasks.flatMap((task) => task.labels).map((label) => [label.name.toLowerCase(), label]),
    );
    if (wanted.size > 0) {
      const have = await this.prisma.label.findMany({
        where: {
          name: { in: [...wanted.values()].map((label) => label.name), mode: "insensitive" },
        },
        select: { name: true },
      });
      const present = new Set(have.map((label) => label.name.toLowerCase()));
      for (const label of wanted.values()) {
        if (present.has(label.name.toLowerCase())) continue;
        // Somebody else may make the same label at the same time: then theirs counts.
        await this.prisma.label
          .create({ data: { name: label.name, color: label.color } })
          .catch(() => undefined);
      }
    }
    const labels = new Map(
      (
        await this.prisma.label.findMany({
          where: {
            name: { in: [...wanted.values()].map((label) => label.name), mode: "insensitive" },
          },
          select: { id: true, name: true },
        })
      ).map((label) => [label.name.toLowerCase(), label.id]),
    );
    const people = await this.matchPeople(plan);

    const projectId = await this.prisma.$transaction(
      async (tx) => {
        const project = await tx.project.create({
          data: { name, visibility, ownerId: user.id, kind: "PROJECT", color: plan.color ?? null },
          select: { id: true },
        });
        // One event for the whole project, not one per task (F5).
        await this.webhooks.projectCreated(tx, project.id, user.id, now);
        const columns = await tx.column.createManyAndReturn({
          data: [...plan.columns, BOARD_COLUMNS[languageOf(user.language)][2]].map(
            (column, position) => ({
              projectId: project.id,
              name: column,
              position,
              isDone: position === plan.columns.length,
              // The limit of a list of Trello (C13); the added done column has none.
              wipLimit: plan.columnLimits?.[position] ?? null,
            }),
          ),
          select: { id: true, position: true },
        });
        const columnAt = new Map(columns.map((column) => [column.position, column.id]));
        const doneColumn = columnAt.get(plan.columns.length) ?? "";
        const places = new Map<string, number>();
        const planned = plan.tasks.map((task) => {
          const columnId = task.done ? doneColumn : (columnAt.get(task.column) ?? doneColumn);
          const position = places.get(columnId) ?? 0;
          places.set(columnId, position + 1);
          return { task, columnId, position };
        });
        const created = await tx.task.createManyAndReturn({
          data: planned.map(({ task, columnId, position }) => ({
            projectId: project.id,
            columnId,
            position,
            title: task.title,
            description: task.description,
            priority: task.priority,
            starred: task.starred,
            done: task.done,
            doneAt: task.done ? now : null,
            dueDate: task.due ? day(task.due.date) : null,
            dueAt: task.due?.time
              ? zonedTimeToInstant(task.due.date, task.due.time, user.timezone)
              : null,
            // Already due or past on the day of the import: the daily check tells nobody, also
            // after a done task is opened again, until someone changes its due date.
            dueQuiet: task.due !== null && task.due.date <= today,
            startDate: task.start ? day(task.start) : null,
            creatorId: user.id,
            createdAt: now,
          })),
          select: { id: true, columnId: true, position: true },
        });
        const idAt = new Map(created.map((row) => [`${row.columnId}:${row.position}`, row.id]));
        const made = planned.map(({ task, columnId, position }) => ({
          task,
          id: idAt.get(`${columnId}:${position}`) ?? "",
        }));
        // Every task starts its history (A12).
        await tx.taskEvent.createMany({
          data: made.map(({ id }) => ({
            taskId: id,
            projectId: project.id,
            actorId: user.id,
            kind: "CREATED" as const,
            createdAt: now,
            updatedAt: now,
          })),
        });
        await tx.subtask.createMany({
          data: made.flatMap(({ task, id }) =>
            task.subtasks.map((subtask, position) => ({
              taskId: id,
              title: subtask.title,
              done: subtask.done,
              position,
            })),
          ),
        });
        await tx.taskLabel.createMany({
          data: made.flatMap(({ task, id }) =>
            [...new Set(task.labels.map((label) => labels.get(label.name.toLowerCase())))]
              .filter((labelId) => labelId !== undefined)
              .map((labelId) => ({ taskId: id, labelId })),
          ),
          skipDuplicates: true,
        });
        // Only people with access to the new project can be responsible (spec 4.1).
        const allowed = new Set(
          (await this.projects.peopleWithAccess(project.id, tx)).map((person) => person.id),
        );
        await tx.taskAssignee.createMany({
          data: made.flatMap(({ task, id }) =>
            [...new Set(task.people.map((person) => people.get(personKey(person))?.id))]
              .filter((userId) => userId !== undefined && allowed.has(userId))
              .map((userId) => ({ taskId: id, userId: userId ?? "" })),
          ),
          skipDuplicates: true,
        });
        // Comments of Trello come from the user, with who wrote them and when in the first line.
        const dateText = (at: string) => {
          const instant = new Date(at);
          if (Number.isNaN(instant.getTime())) return "";
          const [year, month, date] = dateInZone(instant, user.timezone).split("-");
          return `${String(Number(date))}.${String(Number(month))}.${year ?? ""}`;
        };
        await tx.comment.createMany({
          data: made.flatMap(({ task, id }) =>
            task.comments.map((comment, index) => ({
              taskId: id,
              authorId: user.id,
              body: cutText(
                `${[comment.author, dateText(comment.at)].filter(Boolean).join(", ")}:\n${comment.text}`,
                COMMENT_MAX,
              ).text,
              // In the order of the file, a millisecond apart.
              createdAt: new Date(now.getTime() + index),
            })),
          ),
        });
        await tx.attachment.createMany({
          data: made.flatMap(({ task, id }) =>
            task.links.map((link) => ({
              taskId: id,
              kind: "LINK" as const,
              name: link.title ?? cutText(link.url, 200).text,
              url: link.url,
              creatorId: user.id,
            })),
          ),
        });
        await recordAudit(tx, {
          kind: "IMPORTED",
          actorId: user.id,
          targetUserId: user.id,
          projectId: project.id,
          client,
          details: { source: plan.source, tasks: plan.tasks.length },
        });
        return project.id;
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
    this.live.projects(await this.live.accessOf(projectId));
    return this.projects.ownedInfo(user.id, projectId);
  }
}
