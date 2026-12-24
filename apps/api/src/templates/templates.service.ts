import {
  addDays,
  applyProjectTemplateRequestSchema,
  type ApplyTaskTemplateRequest,
  createProjectTemplateRequestSchema,
  createTaskTemplateRequestSchema,
  dateInZone,
  fieldValueFor,
  dueDay,
  PROJECT_COPY_MAX_TASKS,
  type ProjectDetails,
  type ProjectTemplateContent,
  projectTemplateContentSchema,
  type ProjectTemplateInfo,
  type TaskDetails,
  type TaskTemplateContent,
  taskTemplateContentSchema,
  type TaskTemplateInfo,
  TEMPLATES_PER_USER,
  type TemplateTask,
  timeInZone,
  type UpdateTemplateRequest,
  zonedTimeToInstant,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";
import type { z } from "zod";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { type Actor, TasksService } from "../tasks/tasks.service.js";
import { WebhookEvents } from "../webhooks/webhook-events.js";
import {
  actionsFromTemplate,
  type Carry,
  storedActions,
  storedSteps,
  storedTrigger,
  templateActions,
  templateTrigger,
  triggerFromTemplate,
} from "../automation/carry.js";
import { savedNow } from "../automation/rule-saver.js";
import { columnsOf, optionsOf, valueOf } from "../fields/field-values.js";

export type CreateTaskTemplate = z.output<typeof createTaskTemplateRequestSchema>;
export type CreateProjectTemplate = z.output<typeof createProjectTemplateRequestSchema>;
export type ApplyProjectTemplate = z.output<typeof applyProjectTemplateRequestSchema>;

type Kind = "task" | "project";

const owner = { select: { id: true, name: true, initials: true } } as const;
const day = (date: string) => new Date(`${date}T00:00:00.000Z`);

interface TemplateRow {
  readonly id: string;
  readonly ownerId: string;
  readonly name: string;
  readonly visibility: "PRIVATE" | "TEAM";
  readonly content: Prisma.JsonValue;
  readonly createdAt: Date;
  readonly owner: { id: string; name: string; initials: string };
}

/** What a template keeps of a task: everything but people, files, talk and repetition. */
interface SourceTask {
  readonly title: string;
  readonly description: string;
  readonly priority: TemplateTask["priority"];
  readonly labelIds: readonly string[];
  readonly subtasks: readonly { title: string; minutes: number | null }[];
  readonly dueDate: Date | string | null;
  readonly dueAt: Date | string | null;
  readonly startDate: Date | string | null;
  readonly deadline: Date | string | null;
  readonly milestone: boolean;
  readonly estimateMinutes: number | null;
}

const isoDay = (value: Date | string | null): string | null =>
  value === null ? null : (typeof value === "string" ? value : value.toISOString()).slice(0, 10);

/** The days of a task (its start, its due day and its hard deadline) in the time zone of the person who saves. */
function daysOf(
  task: SourceTask,
  timeZone: string,
): { start: string | null; due: string | null; deadline: string | null } {
  const dueAt = task.dueAt === null ? null : new Date(task.dueAt);
  const due = dueDay(
    { dueDate: isoDay(task.dueDate), dueAt: dueAt?.toISOString() ?? null, done: false },
    timeZone,
  );
  return {
    start: task.milestone ? null : isoDay(task.startDate),
    due,
    deadline: isoDay(task.deadline),
  };
}

/** A task as a template keeps it, with its days counted from `base`. */
function templateTask(task: SourceTask, base: string, timeZone: string): TemplateTask {
  const { start, due, deadline } = daysOf(task, timeZone);
  const offset = (value: string) =>
    Math.round((day(value).getTime() - day(base).getTime()) / 864e5);
  return {
    title: task.title,
    description: task.description,
    priority: task.priority,
    labelIds: [...task.labelIds],
    subtasks: task.subtasks.map((item) => ({ title: item.title, minutes: item.minutes })),
    due:
      due === null
        ? null
        : {
            day: offset(due),
            time: task.dueAt === null ? null : timeInZone(new Date(task.dueAt), timeZone),
          },
    start: start === null ? null : offset(start),
    deadline: deadline === null ? null : offset(deadline),
    milestone: task.milestone,
    estimateMinutes: task.estimateMinutes,
  };
}

/** The earliest day among the starts, due days and hard deadlines of these tasks; today without one. */
function earliestDay(tasks: readonly SourceTask[], timeZone: string, now: Date): string {
  const days = tasks.flatMap((task) => {
    const { start, due, deadline } = daysOf(task, timeZone);
    return [start, due, deadline].filter((value) => value !== null);
  });
  return days.length === 0 ? dateInZone(now, timeZone) : days.reduce((a, b) => (a < b ? a : b));
}

/**
 * Templates (E1, E2): tasks and projects kept as patterns. A template belongs to the user who
 * made it from something they could read. "Privat" is seen by the owner alone; "Team" by every
 * user, who may use it. Only the owner renames it, changes who sees it or deletes it; for
 * anybody else who sees it that is refused (403), and a template they do not see does not
 * exist for them (404).
 *
 * Using a template creates new work like the user would by hand, with the same rights: a task
 * needs "Bearbeiten" in its project; a project belongs to the user. Labels deleted since and
 * customers archived since are left out without a word.
 */
/**
 * What a template may hold is less than what a task may have (at most 200 checklist items,
 * 50 labels, days within ten years). Content beyond that is refused when it is saved, so that
 * no template is stored that could not be read again.
 */
function fitsTemplate<T>(schema: z.ZodType<T>, content: unknown): T {
  const checked = schema.safeParse(content);
  if (!checked.success) {
    throw new ApiError(400, "TEMPLATE_TOO_LARGE", "This cannot be kept as a template");
  }
  return checked.data;
}

@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly tasks: TasksService,
    private readonly live: LiveEventsService,
    private readonly webhooks: WebhookEvents,
  ) {}

  // ---------------------------------------------------------------- task templates (E1)

  /** The task templates the user sees: their own and those of the team, by name. */
  async listTaskTemplates(userId: string): Promise<TaskTemplateInfo[]> {
    const rows = await this.prisma.taskTemplate.findMany({
      where: this.visibleWhere(userId),
      include: { owner },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return rows.flatMap((row) => {
      const content = taskTemplateContentSchema.safeParse(row.content);
      return content.success ? [{ ...this.base(row, userId), content: content.data }] : [];
    });
  }

  /** Keeps a task the user can read as a template; its earliest day becomes day 0. */
  async createTaskTemplate(
    actor: Actor,
    input: CreateTaskTemplate,
    now = new Date(),
  ): Promise<TaskTemplateInfo[]> {
    const task = await this.tasks.get(actor.id, input.taskId);
    const source = fromDetails(task);
    const content: TaskTemplateContent = fitsTemplate(
      taskTemplateContentSchema,
      templateTask(source, earliestDay([source], actor.timezone, now), actor.timezone),
    );
    await this.changing(
      "task",
      actor.id,
      async (tx) => {
        await this.requireRoom(tx, "task", actor.id, input.name);
        await tx.taskTemplate.create({
          data: {
            ownerId: actor.id,
            name: input.name,
            visibility: input.visibility,
            content: { ...content },
          },
        });
      },
      input.visibility === "TEAM",
    );
    return this.listTaskTemplates(actor.id);
  }

  /**
   * A new task in a project from a template. Its days count from today on the user's own
   * calendar; it goes where a new task goes unless a column is given.
   */
  async applyTaskTemplate(
    actor: Actor,
    templateId: string,
    input: ApplyTaskTemplateRequest,
    now = new Date(),
  ): Promise<TaskDetails> {
    const row = await this.prisma.taskTemplate.findFirst({
      where: { id: templateId, ...this.visibleWhere(actor.id) },
    });
    if (!row) throw notFound();
    const content = taskTemplateContentSchema.parse(row.content);
    const today = dateInZone(now, actor.timezone);
    const labelIds = await this.existingLabels(content.labelIds);
    return this.tasks.create(
      actor,
      input.projectId,
      {
        title: input.title ?? content.title,
        description: content.description,
        ...(input.columnId ? { columnId: input.columnId } : {}),
        ...(content.due
          ? { due: { date: addDays(today, content.due.day), time: content.due.time } }
          : {}),
        ...(content.start !== null && !content.milestone
          ? { start: addDays(today, content.start) }
          : {}),
        ...(content.deadline == null ? {} : { deadline: addDays(today, content.deadline) }),
        ...(content.milestone ? { milestone: true } : {}),
        ...(content.estimateMinutes ? { estimateMinutes: content.estimateMinutes } : {}),
        priority: content.priority,
      },
      { labelIds, subtasks: content.subtasks },
    );
  }

  // ------------------------------------------------------------- project templates (E2)

  /** The project templates the user sees: their own and those of the team, by name. */
  async listProjectTemplates(userId: string): Promise<ProjectTemplateInfo[]> {
    const rows = await this.prisma.projectTemplate.findMany({
      where: this.visibleWhere(userId),
      include: { owner },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return rows.flatMap((row) => {
      const parsed = projectTemplateContentSchema.safeParse(row.content);
      if (!parsed.success) return [];
      const content = parsed.data;
      const days = content.tasks.flatMap((task) => [
        ...(task.due ? [task.due.day] : []),
        ...(task.start === null ? [] : [task.start]),
        ...(task.deadline == null ? [] : [task.deadline]),
      ]);
      return [
        {
          ...this.base(row, userId),
          kind: content.kind,
          columns: content.columns.map((column) => column.name),
          taskCount: content.tasks.length,
          milestoneCount: content.tasks.filter((task) => task.milestone).length,
          days: Math.max(0, ...days),
        },
      ];
    });
  }

  /**
   * Keeps a project or list the user can read as a template, also an archived one: columns,
   * customer, every task that is neither in the trash nor in the archive, and the
   * predecessors among them. What lies in the done column starts in the first other column.
   */
  async createProjectTemplate(
    actor: Actor,
    input: CreateProjectTemplate,
    now = new Date(),
  ): Promise<ProjectTemplateInfo[]> {
    const project = await this.projects.get(actor.id, input.projectId);
    if (project.kind === "INBOX") {
      throw new ApiError(400, "INBOX_FIXED", "The inbox cannot be kept as a template");
    }
    const content = await this.prisma.$transaction(async (tx) => {
      // The board holds still while it is read, as for a copy.
      await tx.$queryRaw`SELECT 1 FROM projects WHERE id = ${input.projectId}::uuid FOR SHARE`;
      const columns = await tx.column.findMany({
        where: { projectId: input.projectId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, name: true, isDone: true, wipLimit: true },
      });
      const rows = await tx.task.findMany({
        where: { projectId: input.projectId, deletedAt: null, archivedAt: null },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        take: PROJECT_COPY_MAX_TASKS + 1,
        include: {
          subtasks: { orderBy: [{ position: "asc" }, { id: "asc" }] },
          labels: { select: { labelId: true } },
          fieldValues: true,
        },
      });
      if (rows.length > PROJECT_COPY_MAX_TASKS) {
        throw new ApiError(
          400,
          "PROJECT_TOO_LARGE",
          `A project with more than ${String(PROJECT_COPY_MAX_TASKS)} tasks cannot be kept`,
        );
      }
      const relations = await tx.taskRelation.findMany({
        where: {
          type: "BLOCKS",
          fromTaskId: { in: rows.map((row) => row.id) },
          toTaskId: { in: rows.map((row) => row.id) },
        },
        select: { fromTaskId: true, toTaskId: true },
      });
      const fields = await tx.projectField.findMany({
        where: { projectId: input.projectId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
      });
      const buttons = await tx.projectButton.findMany({
        where: { projectId: input.projectId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
      });
      const rules = await tx.projectRule.findMany({
        where: { projectId: input.projectId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
      });
      return { columns, rows, relations, fields, buttons, rules };
    });
    const fieldIndex = new Map(content.fields.map((field, index) => [field.id, index]));

    const columnIndex = new Map(content.columns.map((column, index) => [column.id, index]));
    const done = content.columns.findIndex((column) => column.isDone);
    const firstOther = content.columns.findIndex((column) => !column.isDone);
    // Columns in board order, then tasks column by column, as the board shows them.
    const ordered = [...content.rows].sort((a, b) => {
      const columnA = columnIndex.get(a.columnId) ?? 0;
      const columnB = columnIndex.get(b.columnId) ?? 0;
      return columnA - columnB || a.position - b.position;
    });
    const sources = ordered.map((row) => ({
      row,
      source: {
        title: row.title,
        description: row.description,
        priority: row.priority,
        labelIds: row.labels.map((label) => label.labelId),
        subtasks: row.subtasks,
        dueDate: row.dueDate,
        dueAt: row.dueAt,
        startDate: row.startDate,
        deadline: row.deadline,
        milestone: row.milestone,
        estimateMinutes: row.estimateMinutes,
      } satisfies SourceTask,
    }));
    const base = earliestDay(
      sources.map((entry) => entry.source),
      actor.timezone,
      now,
    );
    const indexOf = new Map(ordered.map((row, index) => [row.id, index]));
    // Buttons and rules (E3, E4) through carry.ts: columns by place, no people. Labels go by
    // their id, as those of the tasks; what is gone by then is left out when it is used.
    const carry: Carry<number> = {
      column: (id) => columnIndex.get(id),
      person: () => false,
      label: () => true,
    };
    const buttons = content.buttons.flatMap((button) => {
      const steps = templateActions(storedSteps(button.steps), carry);
      return steps.length > 0 ? [{ name: button.name, steps }] : [];
    });
    const rules = content.rules.flatMap((rule) => {
      const stored = storedTrigger(rule.trigger);
      const trigger = stored ? templateTrigger(stored, carry) : null;
      const actions = templateActions(storedActions(rule.actions), carry);
      return trigger && actions.length > 0
        ? [{ name: rule.name, trigger, actions, enabled: rule.enabled }]
        : [];
    });
    const template: ProjectTemplateContent = {
      kind: project.kind === "LIST" ? "LIST" : "PROJECT",
      columns: content.columns.map((column) => ({
        name: column.name,
        done: column.isDone,
        // The limit of open cards (C13); a list has none.
        ...(column.wipLimit !== null && project.kind !== "LIST" ? { limit: column.wipLimit } : {}),
      })),
      customerId: project.customer?.id ?? null,
      // The colour of the project (C15), only where it has one.
      ...(project.color ? { color: project.color } : {}),
      // Own fields (A15), only where there are some.
      ...(content.fields.length > 0
        ? {
            fields: content.fields.map((field) => ({
              name: field.name,
              kind: field.kind,
              options: optionsOf(field.options),
            })),
          }
        : {}),
      tasks: sources.map(({ row, source }) => {
        const column = columnIndex.get(row.columnId) ?? 0;
        const values = row.fieldValues.flatMap((stored) => {
          const field = fieldIndex.get(stored.fieldId);
          const value = valueOf(stored);
          return field === undefined || value === null ? [] : [{ field, value }];
        });
        return {
          ...templateTask(source, base, actor.timezone),
          // Every task of a new project starts open: none starts in the done column.
          column: column === done && firstOther >= 0 ? firstOther : column,
          ...(values.length > 0 ? { values } : {}),
        };
      }),
      dependencies: content.relations.flatMap((relation) => {
        const from = indexOf.get(relation.fromTaskId);
        const to = indexOf.get(relation.toTaskId);
        return from === undefined || to === undefined ? [] : [{ from, to }];
      }),
      // Buttons and rules (E3, E4), only where there are some; the form stays behind.
      ...(buttons.length > 0 ? { buttons } : {}),
      ...(rules.length > 0 ? { rules } : {}),
    };
    const checked = fitsTemplate(projectTemplateContentSchema, template);
    await this.changing(
      "project",
      actor.id,
      async (tx) => {
        await this.requireRoom(tx, "project", actor.id, input.name);
        await tx.projectTemplate.create({
          data: {
            ownerId: actor.id,
            name: input.name,
            visibility: input.visibility,
            content: { ...checked },
          },
        });
      },
      input.visibility === "TEAM",
    );
    return this.listProjectTemplates(actor.id);
  }

  /**
   * A new project or list from a template, owned by the user, all in one step: columns,
   * customer, tasks with their checklists, labels and days counted from `start`, milestones
   * and predecessors. Either all of it is there, or nothing.
   */
  async applyProjectTemplate(
    actor: Actor,
    templateId: string,
    input: ApplyProjectTemplate,
  ): Promise<ProjectDetails> {
    const row = await this.prisma.projectTemplate.findFirst({
      where: { id: templateId, ...this.visibleWhere(actor.id) },
    });
    if (!row) throw notFound();
    const content = projectTemplateContentSchema.parse(row.content);
    const buttons = content.buttons ?? [];
    const rules = content.rules ?? [];
    const labels = new Set(
      await this.existingLabels([
        ...content.tasks.flatMap((task) => task.labelIds),
        ...[
          ...buttons.flatMap((button) => button.steps),
          ...rules.flatMap((rule) => rule.actions),
        ].flatMap((action) => ("labelId" in action ? [action.labelId] : [])),
        ...rules.flatMap((rule) =>
          rule.trigger.kind === "LABEL_ADDED" ? [rule.trigger.labelId] : [],
        ),
      ]),
    );
    const customer =
      content.customerId === null
        ? null
        : await this.prisma.customer.findFirst({
            where: { id: content.customerId, status: "ACTIVE" },
            select: { id: true },
          });
    const date = (offset: number) => addDays(input.start, offset);

    const projectId = await this.prisma.$transaction(
      async (tx) => {
        const project = await tx.project.create({
          data: {
            name: input.name,
            kind: content.kind,
            visibility: input.visibility,
            ownerId: actor.id,
            customerId: customer?.id ?? null,
            color: content.color ?? null,
          },
          select: { id: true },
        });
        // One event for the whole project, not one per task (F5).
        await this.webhooks.projectCreated(tx, project.id, actor.id);
        const columns = await tx.column.createManyAndReturn({
          data: content.columns.map((column, position) => ({
            projectId: project.id,
            name: column.name,
            position,
            isDone: column.done,
            wipLimit: column.done ? null : (column.limit ?? null),
          })),
          select: { id: true, position: true },
        });
        const columnAt = new Map(columns.map((column) => [column.position, column.id]));
        const places = new Map<number, number>();
        const planned = content.tasks.map((task) => {
          const position = places.get(task.column) ?? 0;
          places.set(task.column, position + 1);
          return { task, columnId: columnAt.get(task.column) ?? "", position };
        });
        const created = await tx.task.createManyAndReturn({
          data: planned.map(({ task, columnId, position }) => {
            const due = task.due ? date(task.due.day) : null;
            return {
              projectId: project.id,
              columnId,
              position,
              title: task.title,
              description: task.description,
              priority: task.priority,
              milestone: task.milestone,
              estimateMinutes: task.estimateMinutes ?? null,
              creatorId: actor.id,
              dueDate: due === null ? null : day(due),
              dueAt:
                due !== null && task.due?.time
                  ? zonedTimeToInstant(due, task.due.time, actor.timezone)
                  : null,
              startDate: task.start === null || task.milestone ? null : day(date(task.start)),
              deadline: task.deadline == null ? null : day(date(task.deadline)),
            };
          }),
          select: { id: true, columnId: true, position: true },
        });
        // Every new task starts its history (A12).
        await tx.taskEvent.createMany({
          data: created.map((entry) => ({
            taskId: entry.id,
            projectId: project.id,
            actorId: actor.id,
            kind: "CREATED" as const,
          })),
        });
        const idAt = new Map(
          created.map((entry) => [`${entry.columnId}:${entry.position}`, entry.id]),
        );
        const ids = planned.map(
          ({ columnId, position }) => idAt.get(`${columnId}:${position}`) ?? "",
        );
        await tx.subtask.createMany({
          data: planned.flatMap(({ task }, index) =>
            task.subtasks.map((item, position) => ({
              taskId: ids[index] ?? "",
              title: item.title,
              minutes: item.minutes,
              position,
            })),
          ),
        });
        await tx.taskLabel.createMany({
          data: planned.flatMap(({ task }, index) =>
            task.labelIds
              .filter((labelId) => labels.has(labelId))
              .map((labelId) => ({ taskId: ids[index] ?? "", labelId })),
          ),
          skipDuplicates: true,
        });
        // Own fields (A15) with their values; a value that does not fit its field is left out.
        const fields = content.fields ?? [];
        const madeFields = await tx.projectField.createManyAndReturn({
          data: fields.map((field, position) => ({
            projectId: project.id,
            name: field.name,
            kind: field.kind,
            position,
            options: field.kind === "CHOICE" ? field.options : [],
          })),
          select: { id: true, name: true },
        });
        const fieldAt = fields.map((field) => ({
          field,
          id: madeFields.find((made) => made.name === field.name)?.id ?? "",
        }));
        await tx.taskFieldValue.createMany({
          data: planned.flatMap(({ task }, index) =>
            (task.values ?? []).flatMap((entry) => {
              const target = fieldAt[entry.field];
              if (!target) return [];
              const value = fieldValueFor(target.field, entry.value);
              return value === null
                ? []
                : [
                    {
                      taskId: ids[index] ?? "",
                      fieldId: target.id,
                      ...columnsOf(target.field.kind, value),
                    },
                  ];
            }),
          ),
          skipDuplicates: true,
        });
        // The predecessors of the template have no circle (its schema checks that).
        await tx.taskRelation.createMany({
          data: content.dependencies.map((entry) => ({
            fromTaskId: ids[entry.from] ?? "",
            toTaskId: ids[entry.to] ?? "",
            type: "BLOCKS" as const,
            creatorId: actor.id,
          })),
        });
        // Buttons and rules (E3, E4) with the columns of the new project; an action with a
        // label that is gone is left out, and with it a button or rule that has none left.
        const columnIds = content.columns.map((_, position) => columnAt.get(position) ?? "");
        const has = (labelId: string) => labels.has(labelId);
        const madeButtons = buttons.flatMap((button) => {
          const steps = actionsFromTemplate(button.steps, columnIds, has);
          return steps.length > 0 ? [{ name: button.name, steps }] : [];
        });
        await tx.projectButton.createMany({
          data: madeButtons.map((button, position) => ({
            projectId: project.id,
            ...button,
            position,
          })),
        });
        const madeRules = rules.flatMap((rule) => {
          const trigger = triggerFromTemplate(rule.trigger, columnIds, has);
          const actions = actionsFromTemplate(rule.actions, columnIds, has);
          return trigger && actions.length > 0
            ? [{ name: rule.name, trigger, actions, enabled: rule.enabled }]
            : [];
        });
        await tx.projectRule.createMany({
          data: madeRules.map((rule, position) => ({
            projectId: project.id,
            ...rule,
            position,
            // A rule by time (E6) acts as the person who used the template.
            ...savedNow(actor),
          })),
        });
        return project.id;
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
    this.live.projects(await this.live.accessOf(projectId));
    return this.projects.get(actor.id, projectId);
  }

  // ---------------------------------------------------------------------- both kinds

  /** Renames a template or changes who sees it. Only its owner may. */
  async update(
    kind: Kind,
    userId: string,
    templateId: string,
    changes: UpdateTemplateRequest,
  ): Promise<void> {
    // Whether the team sees the template before or after: then everybody hears of it.
    const seen = { byTeam: false };
    await this.changing(kind, userId, async (tx) => {
      const row = await this.requireOwn(tx, kind, userId, templateId);
      seen.byTeam = row.visibility === "TEAM" || changes.visibility === "TEAM";
      if (changes.name !== undefined) {
        const others = await this.names(tx, kind, userId, templateId);
        requireFreeName(others, changes.name, kind);
      }
      const data = {
        ...(changes.name === undefined ? {} : { name: changes.name }),
        ...(changes.visibility === undefined ? {} : { visibility: changes.visibility }),
      };
      if (kind === "task") await tx.taskTemplate.update({ where: { id: templateId }, data });
      else await tx.projectTemplate.update({ where: { id: templateId }, data });
    });
    if (seen.byTeam) this.live.templates();
  }

  /** Deletes a template. What was made from it stays. Only its owner may. */
  async remove(kind: Kind, userId: string, templateId: string): Promise<void> {
    const seen = { byTeam: false };
    await this.changing(kind, userId, async (tx) => {
      const row = await this.requireOwn(tx, kind, userId, templateId);
      seen.byTeam = row.visibility === "TEAM";
      if (kind === "task") await tx.taskTemplate.delete({ where: { id: templateId } });
      else await tx.projectTemplate.delete({ where: { id: templateId } });
    });
    if (seen.byTeam) this.live.templates();
  }

  private visibleWhere(userId: string) {
    return { OR: [{ ownerId: userId }, { visibility: "TEAM" as const }] };
  }

  private base(row: TemplateRow, userId: string) {
    return {
      id: row.id,
      name: row.name,
      visibility: row.visibility,
      owner: row.owner,
      mine: row.ownerId === userId,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /** Of these labels, the ones that still exist, in the given order. */
  private async existingLabels(ids: readonly string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const found = await this.prisma.label.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true },
    });
    const known = new Set(found.map((label) => label.id));
    return [...new Set(ids)].filter((id) => known.has(id));
  }

  /** The template, when the user owns it; seen but not owned is refused, unseen not found. */
  private async requireOwn(
    tx: Prisma.TransactionClient,
    kind: Kind,
    userId: string,
    templateId: string,
  ): Promise<{ visibility: "PRIVATE" | "TEAM" }> {
    const where = { id: templateId, ...this.visibleWhere(userId) };
    const select = { ownerId: true, visibility: true } as const;
    const row =
      kind === "task"
        ? await tx.taskTemplate.findFirst({ where, select })
        : await tx.projectTemplate.findFirst({ where, select });
    if (!row) throw notFound();
    if (row.ownerId !== userId) {
      throw new ApiError(403, "FORBIDDEN", "Only the owner changes a template");
    }
    return row;
  }

  private async names(
    tx: Prisma.TransactionClient,
    kind: Kind,
    userId: string,
    except?: string,
  ): Promise<{ name: string }[]> {
    const where = { ownerId: userId, ...(except ? { id: { not: except } } : {}) };
    return kind === "task"
      ? tx.taskTemplate.findMany({ where, select: { name: true } })
      : tx.projectTemplate.findMany({ where, select: { name: true } });
  }

  /** The limit per user and a name of its own. */
  private async requireRoom(
    tx: Prisma.TransactionClient,
    kind: Kind,
    userId: string,
    name: string,
  ): Promise<void> {
    const names = await this.names(tx, kind, userId);
    if (names.length >= TEMPLATES_PER_USER) {
      throw new ApiError(
        400,
        "TOO_MANY_TEMPLATES",
        `At most ${String(TEMPLATES_PER_USER)} templates of each kind`,
      );
    }
    requireFreeName(names, name, kind);
  }

  /**
   * Runs a change to the user's templates. Changes of one user wait for each other, so that
   * the limit and the unique names hold also when two requests come at the same moment; the
   * database guards the names as well. The owner's other tabs hear of it, everybody when the
   * template is or was shared with the team.
   */
  private async changing(
    kind: Kind,
    userId: string,
    change: (tx: Prisma.TransactionClient) => Promise<void>,
    shared = false,
  ): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
        await change(tx);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw nameTaken(kind);
      }
      throw error;
    }
    this.live.me(userId);
    if (shared) this.live.templates();
  }
}

function fromDetails(task: TaskDetails): SourceTask {
  return {
    title: task.title,
    description: task.description,
    priority: task.priority,
    labelIds: task.labels.map((label) => label.id),
    subtasks: task.subtasks.map((item) => ({ title: item.title, minutes: item.minutes })),
    dueDate: task.dueDate,
    dueAt: task.dueAt,
    startDate: task.startDate ?? null,
    deadline: task.deadline ?? null,
    milestone: task.milestone ?? false,
    estimateMinutes: task.estimateMinutes ?? null,
  };
}

function notFound(): ApiError {
  return new ApiError(404, "NOT_FOUND", "Template not found");
}

function nameTaken(kind: Kind): ApiError {
  return new ApiError(
    409,
    "NAME_TAKEN",
    `A ${kind === "task" ? "task" : "project"} template with this name exists already`,
  );
}

/** Two templates of one kind and owner never share a name, whatever the letter case. */
function requireFreeName(others: readonly { name: string }[], name: string, kind: Kind): void {
  const wanted = name.toLocaleLowerCase("de");
  if (others.some((entry) => entry.name.toLocaleLowerCase("de") === wanted)) {
    throw nameTaken(kind);
  }
}
