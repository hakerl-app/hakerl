import {
  type AutomationAction,
  dateInZone,
  DELETED_ACCOUNT_NAMES,
  EXPORT_MAX_TASKS,
  type ExportAutomationAction,
  type ExportFile,
  type ExportProject,
  type ExportRuleTrigger,
  type ExportTask,
  INBOX_NAMES,
  type Language,
  languageOf,
  progressOf,
  type RuleTrigger,
  type TaskPriority,
  timeInZone,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { taskVisibleWhere } from "../projects/project-access.js";
import { projectColor, ProjectsService } from "../projects/projects.service.js";
import { toCsv } from "./csv.js";
import { storedActions, storedSteps, storedTrigger } from "../automation/carry.js";
import { forFieldValues, optionsOf, wordsOf } from "../fields/field-values.js";

const iso = (date: Date | null) => (date === null ? null : date.toISOString());
const day = (date: Date | null) => (date === null ? null : date.toISOString().slice(0, 10));

/** The words of the table, as the interface has them (J8). */
const WORDS: Readonly<
  Record<
    Language,
    {
      readonly priority: Readonly<Record<TaskPriority, string>>;
      readonly kind: Readonly<Record<ExportProject["kind"], string>>;
      readonly yes: string;
      readonly no: string;
      readonly minutes: string;
      readonly field: string;
    }
  >
> = {
  de: {
    priority: { NONE: "keine", LOW: "niedrig", MEDIUM: "mittel", HIGH: "hoch" },
    kind: { PROJECT: "Projekt", LIST: "Liste", INBOX: INBOX_NAMES.de },
    yes: "ja",
    no: "nein",
    minutes: "Min.",
    field: "Feld",
  },
  en: {
    priority: { NONE: "none", LOW: "low", MEDIUM: "medium", HIGH: "high" },
    kind: { PROJECT: "Project", LIST: "List", INBOX: INBOX_NAMES.en },
    yes: "yes",
    no: "no",
    minutes: "min",
    field: "Field",
  },
};

/** The columns of the CSV export, in the words of the interface. */
const GERMAN_HEADER = [
  "Projekt",
  "Art",
  "Spalte",
  "Titel",
  "Beschreibung",
  "Erledigt",
  "Erledigt am",
  "Start",
  "Fällig am",
  "Uhrzeit",
  "Priorität",
  "Wichtig",
  "Meilenstein",
  "Zuständig",
  "Labels",
  "Kunde",
  "Unteraufgaben",
  "davon erledigt",
  "Unteraufgaben (Text)",
  "Fortschritt (%)",
  "Schätzung (Min.)",
  "Erfasst (Min.)",
  "Kommentare",
  "Anhänge",
  "Wiederholung",
  "Erstellt von",
  "Erstellt am",
  "Geändert am",
  "Archiviert am",
  "Harter Termin",
] as const;
export const CSV_HEADERS: Readonly<Record<Language, readonly string[]>> = {
  de: GERMAN_HEADER,
  en: [
    "Project",
    "Kind",
    "Column",
    "Title",
    "Description",
    "Done",
    "Done on",
    "Start",
    "Due on",
    "Time",
    "Priority",
    "Important",
    "Milestone",
    "Assigned to",
    "Labels",
    "Customer",
    "Subtasks",
    "Subtasks done",
    "Subtasks (text)",
    "Progress (%)",
    "Estimate (min)",
    "Tracked (min)",
    "Comments",
    "Attachments",
    "Repeats",
    "Created by",
    "Created on",
    "Changed on",
    "Archived on",
    "Hard deadline",
  ],
};

/**
 * Export (F1, spec 4.7): one project, or everything the user can read, as CSV or
 * JSON. Built on ProjectsService.accessibleWhere like every other read, so an export never
 * holds more than the interface shows this user (spec 4.1). Archived projects and
 * archived tasks are part of it; what lies in the trash is not. Files are named, not
 * included: the backup of the whole system is a matter of docs/SICHERUNG.md.
 */
/** What the export holds of a task. */
const forExport = {
  assignees: { select: { user: { select: { name: true } } } },
  labels: { select: { label: { select: { name: true } } } },
  customer: { select: { name: true } },
  creator: { select: { name: true } },
  subtasks: {
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: { title: true, done: true, minutes: true },
  },
  comments: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      body: true,
      createdAt: true,
      editedAt: true,
      author: { select: { name: true } },
    },
  },
  approvals: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: { askedBy: { select: { name: true } }, decider: { select: { name: true } } },
  },
  fieldValues: forFieldValues,
  timeEntries: {
    orderBy: [{ day: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { day: true, minutes: true, note: true, user: { select: { name: true } } },
  },
  attachments: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    // Never the name of the file on the disk.
    select: { kind: true, name: true, url: true, size: true, isCover: true },
  },
} satisfies Prisma.TaskInclude;
type TaskForExport = Prisma.TaskGetPayload<{ include: typeof forExport }>;

type Names = ReadonlyMap<string, string>;

/** An action of a button or rule (E3, E4) in the words of the export. */
function exportAction(
  action: AutomationAction,
  columns: Names,
  labels: Names,
  people: Names,
): ExportAutomationAction {
  switch (action.kind) {
    case "ASSIGN":
      return { kind: action.kind, person: people.get(action.userId) ?? null };
    case "ADD_LABEL":
    case "REMOVE_LABEL":
      return { kind: action.kind, label: labels.get(action.labelId) ?? null };
    case "MOVE_TO_COLUMN":
      return { kind: action.kind, column: columns.get(action.columnId) ?? null };
    default:
      return action;
  }
}

/** What sets a rule off (E3) in the words of the export. */
function exportTrigger(
  trigger: RuleTrigger,
  columns: Names,
  labels: Names,
  people: Names,
): ExportRuleTrigger {
  switch (trigger.kind) {
    case "LABEL_ADDED":
      return { kind: trigger.kind, label: labels.get(trigger.labelId) ?? null };
    case "ASSIGNED":
      return trigger.userId === null
        ? { kind: trigger.kind, anybody: true }
        : { kind: trigger.kind, person: people.get(trigger.userId) ?? null };
    case "MOVED_TO_COLUMN":
      return { kind: trigger.kind, column: columns.get(trigger.columnId) ?? null };
    case "UNCHANGED":
    case "WEEKLY": {
      const { columnId, ...rest } = trigger;
      return columnId === null
        ? { ...rest, anyColumn: true }
        : { ...rest, column: columns.get(columnId) ?? null };
    }
    default:
      return trigger;
  }
}

@Injectable()
export class ExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
  ) {}

  /**
   * @param projectId one project the user can read; without it everything they can read
   * @throws ApiError NOT_FOUND for a project without access; EXPORT_TOO_LARGE beyond the limit
   */
  async collect(
    user: { id: string; name: string; initials: string; language: string },
    projectId?: string,
    now = new Date(),
  ): Promise<ExportFile> {
    if (projectId !== undefined) await this.projects.requireRole(user.id, projectId, "READ");
    const where = {
      AND: [
        this.projects.accessibleWhere(user.id),
        projectId === undefined ? {} : { id: projectId },
      ],
    };
    const size =
      (await this.prisma.task.count({ where: { deletedAt: null, project: where } })) +
      // Tasks of other projects that stand in these too (A17).
      (await this.prisma.taskPlacement.count({
        where: { project: where, task: { deletedAt: null, ...taskVisibleWhere(user.id) } },
      }));
    if (size > EXPORT_MAX_TASKS) {
      throw new ApiError(
        400,
        "EXPORT_TOO_LARGE",
        `An export holds at most ${EXPORT_MAX_TASKS} tasks; export single projects instead`,
      );
    }
    const rows = await this.prisma.project.findMany({
      where,
      // The user's own lists first, then by name: the same order every time.
      orderBy: [{ kind: "desc" }, { name: "asc" }, { id: "asc" }],
      include: {
        owner: { select: { id: true, name: true, initials: true } },
        customer: { select: { name: true } },
        columns: { orderBy: [{ position: "asc" }, { id: "asc" }] },
        fields: { orderBy: [{ position: "asc" }, { id: "asc" }] },
        buttons: { orderBy: [{ position: "asc" }, { id: "asc" }] },
        rules: { orderBy: [{ position: "asc" }, { id: "asc" }] },
        notes: {
          where: { deletedAt: null },
          include: {
            tasks: {
              where: {
                task: {
                  deletedAt: null,
                  ...(projectId === undefined ? taskVisibleWhere(user.id) : { projectId }),
                },
              },
              select: { taskId: true },
              orderBy: [{ createdAt: "asc" }, { taskId: "asc" }],
            },
          },
        },
        tasks: {
          where: { deletedAt: null },
          orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          include: forExport,
        },
      },
    });
    const exported = new Set(rows.map((project) => project.id));
    // Tasks of other projects that stand in exported ones too (A17): under their own project
    // when that one is part of the export, with the further ones in `alsoIn`; else once, under
    // the first exported project they stand in, without the fields of their own project.
    const placed = await this.prisma.taskPlacement.findMany({
      where: {
        projectId: { in: [...exported] },
        // Only tasks the user sees: an archived further project gives no access (A17).
        task: { deletedAt: null, project: { deletedAt: null }, ...taskVisibleWhere(user.id) },
      },
      orderBy: [{ position: "asc" }, { taskId: "asc" }],
      select: { projectId: true, columnId: true, task: { include: forExport } },
    });
    const placedIn = new Map<string, string[]>();
    for (const entry of placed) {
      placedIn.set(entry.task.id, [...(placedIn.get(entry.task.id) ?? []), entry.projectId]);
    }
    const order = new Map(rows.map((project, index) => [project.id, index]));
    const shownIn = new Map<string, string>();
    for (const [taskId, ids] of placedIn) {
      const first = ids.toSorted((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))[0];
      if (first) shownIn.set(taskId, first);
    }
    const seenHomes = new Set(
      (
        await this.prisma.project.findMany({
          where: {
            id: { in: [...new Set(placed.map((entry) => entry.task.projectId))] },
            ...this.projects.accessibleWhere(user.id),
          },
          select: { id: true },
        })
      ).map((project) => project.id),
    );
    const alsoIn = (taskId: string, except: string) => {
      const ids = (placedIn.get(taskId) ?? []).filter((id) => id !== except);
      return ids.length > 0 ? { alsoIn: ids } : {};
    };
    // Buttons and rules (E3, E4) name labels and people by their names.
    const automation = rows.flatMap((project) => [
      ...project.buttons.flatMap((button) => storedSteps(button.steps)),
      ...project.rules.flatMap((rule) => {
        const trigger = storedTrigger(rule.trigger);
        return [...storedActions(rule.actions), ...(trigger ? [trigger] : [])];
      }),
    ]);
    const [labelRows, personRows] = await Promise.all([
      this.prisma.label.findMany({
        where: {
          id: {
            in: [
              ...new Set(
                automation.flatMap((entry) => ("labelId" in entry ? [entry.labelId] : [])),
              ),
            ],
          },
        },
        select: { id: true, name: true },
      }),
      this.prisma.user.findMany({
        where: {
          id: {
            in: [
              ...new Set(
                automation.flatMap((entry) =>
                  "userId" in entry && entry.userId !== null ? [entry.userId] : [],
                ),
              ),
            ],
          },
        },
        select: { id: true, name: true },
      }),
    ]);
    const labelName = new Map(labelRows.map((label) => [label.id, label.name]));
    const personName = new Map(personRows.map((person) => [person.id, person.name]));
    const language = languageOf(user.language);
    const projects: ExportProject[] = rows.map((project) => {
      const place = new Map(project.columns.map((column, index) => [column.id, index]));
      const nameOf = new Map(project.columns.map((column) => [column.id, column.name]));
      const tasks: ExportTask[] = project.tasks
        // Column by column, each in the order of the board.
        .toSorted((a, b) => (place.get(a.columnId) ?? 0) - (place.get(b.columnId) ?? 0))
        .map((task) => ({
          ...exportTask(
            task,
            nameOf.get(task.columnId) ?? "",
            project.customer,
            project.id,
            language,
          ),
          ...alsoIn(task.id, project.id),
        }))
        .concat(
          placed
            .filter(
              (entry) =>
                entry.projectId === project.id &&
                !exported.has(entry.task.projectId) &&
                shownIn.get(entry.task.id) === project.id,
            )
            .toSorted((a, b) => (place.get(a.columnId) ?? 0) - (place.get(b.columnId) ?? 0))
            .map((entry) => {
              const { fields: _own, ...task } = exportTask(
                entry.task,
                nameOf.get(entry.columnId) ?? "",
                null,
                project.id,
                language,
              );
              return {
                ...task,
                homeProjectId: seenHomes.has(entry.task.projectId) ? entry.task.projectId : null,
                ...alsoIn(entry.task.id, project.id),
              };
            }),
        );
      return {
        id: project.id,
        name: project.name,
        kind: project.kind,
        visibility: project.visibility,
        owner: project.owner,
        customer: project.customer?.name ?? null,
        archivedAt: iso(project.archivedAt),
        // The parent only when it is in this export too (C9).
        parentId: project.parentId && exported.has(project.parentId) ? project.parentId : null,
        color: projectColor(project.color),
        createdAt: project.createdAt.toISOString(),
        columns: project.columns.map((column) => ({
          name: column.name,
          done: column.isDone,
          limit: column.wipLimit,
        })),
        fields: project.fields.map((field) => ({
          name: field.name,
          kind: field.kind,
          options: optionsOf(field.options).map((option) => option.name),
        })),
        notes: project.notes
          .toSorted((a, b) => a.title.localeCompare(b.title, "de") || a.id.localeCompare(b.id))
          .map((note) => ({
            title: note.title,
            body: note.body,
            tasks: note.tasks.map((entry) => entry.taskId),
            createdAt: note.createdAt.toISOString(),
            updatedAt: note.updatedAt.toISOString(),
          })),
        tasks,
        buttons: project.buttons.map((button) => ({
          name: button.name,
          steps: storedSteps(button.steps).map((action) =>
            exportAction(action, nameOf, labelName, personName),
          ),
        })),
        rules: project.rules.map((rule) => {
          const trigger = storedTrigger(rule.trigger);
          return {
            name: rule.name,
            enabled: rule.enabled,
            trigger: trigger ? exportTrigger(trigger, nameOf, labelName, personName) : null,
            actions: storedActions(rule.actions).map((action) =>
              exportAction(action, nameOf, labelName, personName),
            ),
          };
        }),
      };
    });
    // Relations only between tasks that are both in the export (A14). Asked for by project:
    // a list of every task would be too long for one query in a large export.
    const taskIds = new Set(projects.flatMap((project) => project.tasks.map((task) => task.id)));
    const projectIds = projects.map((project) => project.id);
    const relations = (
      await this.prisma.taskRelation.findMany({
        where: {
          fromTask: { projectId: { in: projectIds } },
          toTask: { projectId: { in: projectIds } },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { fromTaskId: true, toTaskId: true, type: true },
      })
    ).filter((relation) => taskIds.has(relation.fromTaskId) && taskIds.has(relation.toTaskId));
    return {
      version: 1,
      exportedAt: now.toISOString(),
      exportedBy: { id: user.id, name: user.name, initials: user.initials },
      projects,
      relations,
    };
  }

  /**
   * The export as a table: one line per task. Dates and times are written as the clocks of
   * the user show them.
   */
  csv(file: ExportFile, timezone: string, language: Language): string {
    const words = WORDS[language];
    const yesNo = (value: boolean) => (value ? words.yes : words.no);
    const stamp = (instant: string | null) =>
      instant === null
        ? ""
        : `${dateInZone(new Date(instant), timezone)} ${timeInZone(new Date(instant), timezone)}`;
    const rows = file.projects.flatMap((project) =>
      project.tasks.map((task) => [
        project.name,
        words.kind[project.kind],
        task.column,
        task.title,
        task.description,
        yesNo(task.done),
        stamp(task.doneAt),
        task.startDate ?? "",
        // With a time of day the day is the one on the clocks of the user.
        task.dueAt === null ? (task.dueDate ?? "") : dateInZone(new Date(task.dueAt), timezone),
        task.dueAt === null ? "" : timeInZone(new Date(task.dueAt), timezone),
        words.priority[task.priority],
        yesNo(task.starred),
        yesNo(task.milestone),
        task.assignees.join(", "),
        task.labels.join(", "),
        task.customer ?? "",
        String(task.subtasks.length),
        String(task.subtasks.filter((subtask) => subtask.done).length),
        task.subtasks
          .map(
            (subtask) =>
              `${subtask.done ? "[x]" : "[ ]"} ${subtask.title}${subtask.minutes === null ? "" : ` (${String(subtask.minutes)} ${words.minutes})`}`,
          )
          .join("\n"),
        String(task.progress),
        task.estimateMinutes === undefined || task.estimateMinutes === null
          ? ""
          : String(task.estimateMinutes),
        String((task.timeEntries ?? []).reduce((sum, entry) => sum + entry.minutes, 0)),
        String(task.comments.length),
        String(task.attachments.length),
        yesNo(task.recurrence !== null),
        task.creator,
        stamp(task.createdAt),
        stamp(task.updatedAt),
        stamp(task.archivedAt),
        task.deadline ?? "",
      ]),
    );
    // One more column per own field (A15), by name, over all projects of the export.
    const fieldNames = [
      ...new Set(
        file.projects.flatMap((project) => (project.fields ?? []).map((field) => field.name)),
      ),
    ];
    const withFields = rows.map((row, index) => {
      const task = file.projects.flatMap((project) => project.tasks)[index];
      return [
        ...row,
        ...fieldNames.map((name) => {
          const value = task?.fields?.[name];
          return value === undefined ? "" : String(value);
        }),
      ];
    });
    return toCsv([
      [...CSV_HEADERS[language], ...fieldNames.map((name) => `${words.field}: ${name}`)],
      ...withFields,
    ]);
  }
}

/** A task as the export writes it, in the given column. */
function exportTask(
  task: TaskForExport,
  column: string,
  projectCustomer: { readonly name: string } | null,
  /** The project the task stands under: only its fields go along (A15, A17). */
  projectId: string,
  language: Language,
): ExportTask {
  const deleted = DELETED_ACCOUNT_NAMES[language];
  return {
    id: task.id,
    title: task.title,
    description: task.description,
    column,
    done: task.done,
    doneAt: iso(task.doneAt),
    dueDate: day(task.dueDate),
    dueAt: iso(task.dueAt),
    startDate: day(task.startDate),
    deadline: day(task.deadline),
    milestone: task.milestone,
    priority: task.priority,
    starred: task.starred,
    assignees: task.assignees.map((entry) => entry.user.name).sort(),
    labels: task.labels.map((entry) => entry.label.name).sort(),
    customer: task.customer?.name ?? projectCustomer?.name ?? null,
    recurrence: task.recurrence,
    progress: progressOf({
      done: task.done,
      progress: task.progress,
      subtaskCount: task.subtasks.length,
      subtaskDoneCount: task.subtasks.filter((subtask) => subtask.done).length,
    }),
    progressSet: task.progress !== null,
    estimateMinutes: task.estimateMinutes,
    fields: Object.fromEntries(
      task.fieldValues.flatMap((row) => {
        if (row.field.projectId !== projectId) return [];
        const value = wordsOf(row);
        return value === null ? [] : [[row.field.name, value]];
      }),
    ),
    timeEntries: task.timeEntries.map((entry) => ({
      person: entry.user?.name ?? deleted,
      day: entry.day.toISOString().slice(0, 10),
      minutes: entry.minutes,
      note: entry.note,
    })),
    subtasks: task.subtasks,
    comments: task.comments.map((comment) => ({
      author: comment.author?.name ?? deleted,
      body: comment.body,
      createdAt: comment.createdAt.toISOString(),
      editedAt: iso(comment.editedAt),
    })),
    approvals: task.approvals.map((approval) => ({
      state: approval.state,
      askedBy: approval.askedBy?.name ?? deleted,
      decider: approval.decider?.name ?? deleted,
      question: approval.question,
      remark: approval.remark,
      askedAt: approval.createdAt.toISOString(),
      closedAt: iso(approval.closedAt),
    })),
    attachments: task.attachments.map(({ isCover, ...attachment }) => ({
      ...attachment,
      cover: isCover,
    })),
    creator: task.creator?.name ?? deleted,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    archivedAt: iso(task.archivedAt),
  };
}
