import {
  HISTORY_MERGE_MS,
  HISTORY_PAGE,
  TASK_EVENT_VIA_KINDS,
  type TaskEventField,
  type TaskEventKind,
  type TaskEventValue,
  type TaskEventVia,
  type TaskEventViaKind,
  type TaskHistoryEntry,
  type TaskHistoryPage,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { RuleEvents } from "../automation/rule-events.js";
import { ProjectsService } from "../projects/projects.service.js";
import { WebhookEvents } from "../webhooks/webhook-events.js";
import { FIELDS_WITHOUT_VALUES } from "./history.js";

/** An entry to write. */
export interface NewEvent {
  readonly taskId: string;
  /** The project the task lies in at the time. */
  readonly projectId: string;
  readonly actorId: string | null;
  readonly kind: TaskEventKind;
  readonly field?: TaskEventField;
  readonly before?: TaskEventValue;
  readonly after?: TaskEventValue;
  /** The change of many tasks at once (G4). */
  readonly batchId?: string | undefined;
  /** The button, rule or form that made the change (E3, E4, E5). */
  readonly via?: EventVia | undefined;
}

/** A button, a rule or the form of a project, with its name at the time (spec 4.20). */
export interface EventVia {
  readonly kind: TaskEventViaKind;
  readonly name: string;
  /** The project it belongs to: only its readers learn the name. */
  readonly projectId: string;
  /**
   * For a rule (E3): the chain its run belongs to and how deep in it, so that what it does
   * carries the chain on. Not stored with the entry.
   */
  readonly chain?: string;
  readonly depth?: number;
  /**
   * For the form (E5): whose rights the rules set off by the request use, the person who set
   * the form up; who filled it in has no role in the project. Not stored with the entry.
   */
  readonly rulesActAs?: string | null;
}

type Db = Prisma.TransactionClient;

const json = (value: TaskEventValue | undefined) =>
  value === undefined || value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue);
/** The value with its keys in a fixed order: the database gives them back in its own one. */
const ordered = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(ordered)
    : value !== null && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key, entry]) => [key, ordered(entry)]),
        )
      : value;
const same = (a: unknown, b: unknown) =>
  JSON.stringify(ordered(a ?? null)) === JSON.stringify(ordered(b ?? null));
/** What is stored of a button, rule or form: kind, name and project, no chain. */
const viaStored = (via: EventVia | undefined) =>
  via === undefined ? null : { kind: via.kind, name: via.name, projectId: via.projectId };
const viaJson = (via: EventVia | undefined) =>
  via === undefined ? Prisma.DbNull : (viaStored(via) as Prisma.InputJsonValue);

/** Kinds whose values name another task, and the key that holds its id. */
const NAMES_TASK: Partial<Record<TaskEventKind, true>> = {
  RELATION_ADDED: true,
  RELATION_REMOVED: true,
  MERGED: true,
  NEXT_IN_SERIES: true,
};

/**
 * The history of tasks (A12). Every place that changes a task writes its entries here, in the
 * transaction of the change: either the change and its entry are saved, or neither. Changes
 * of one field by one person within five minutes fold into one entry; when they lead back to
 * where they started, the entry goes.
 *
 * Reading needs "Lesen" on the task. Projects and other tasks in the entries are named only
 * when the reader sees them now (spec 4.1).
 */
@Injectable()
export class HistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly webhooks: WebhookEvents,
    private readonly rules: RuleEvents,
  ) {}

  /**
   * Writes the entries of one change. Webhooks (F5) and rules (E3) hear of it here; entries
   * written with recordAll (copies, templates, imports, putting all done tasks aside) set off
   * no rule.
   */
  async record(db: Db, events: readonly NewEvent[], now = new Date()): Promise<void> {
    // Webhooks and rules hear of every change, before entries fold into one another.
    await this.webhooks.fromHistory(db, events, now);
    await this.rules.fromHistory(db, events, now);
    for (const event of events) {
      if (event.kind === "CHANGED" && event.field && event.actorId) {
        const last = await db.taskEvent.findFirst({
          where: { taskId: event.taskId, kind: "CHANGED", field: event.field },
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        });
        const recent =
          last !== null &&
          last.actorId === event.actorId &&
          // Own fields (A15) share one name in the history: only the same field folds.
          (event.field !== "field" || fieldIdOf(last.after) === fieldIdOf(event.after)) &&
          last.batchId === (event.batchId ?? null) &&
          // A button or a rule never folds into a change by hand, nor the other way round.
          same(last.via, viaStored(event.via)) &&
          now.getTime() - last.updatedAt.getTime() <= HISTORY_MERGE_MS &&
          (await this.isLatest(db, event.taskId, last.id));
        if (last && recent) {
          // Back where it started: the entry goes. A field without values never knows that.
          if (!FIELDS_WITHOUT_VALUES.has(event.field) && same(last.before, event.after)) {
            await db.taskEvent.delete({ where: { id: last.id } });
          } else {
            await db.taskEvent.update({
              where: { id: last.id },
              data: { after: json(event.after), updatedAt: now },
            });
          }
          continue;
        }
      }
      await db.taskEvent.create({
        data: {
          taskId: event.taskId,
          projectId: event.projectId,
          actorId: event.actorId,
          kind: event.kind,
          field: event.field ?? null,
          before: json(event.before),
          after: json(event.after),
          batchId: event.batchId ?? null,
          via: viaJson(event.via),
          createdAt: now,
          updatedAt: now,
        },
      });
    }
  }

  /** Writes many entries at once, without folding: for many tasks made or put aside at once. */
  async recordAll(db: Db, events: readonly NewEvent[], now = new Date()): Promise<void> {
    if (events.length === 0) return;
    await db.taskEvent.createMany({
      data: events.map((event) => ({
        taskId: event.taskId,
        projectId: event.projectId,
        actorId: event.actorId,
        kind: event.kind,
        field: event.field ?? null,
        before: json(event.before),
        after: json(event.after),
        batchId: event.batchId ?? null,
        via: viaJson(event.via),
        createdAt: now,
        updatedAt: now,
      })),
    });
  }

  /** Whether no entry of another field came after this one: only then it may grow. */
  private async isLatest(db: Db, taskId: string, id: string): Promise<boolean> {
    const newest = await db.taskEvent.findFirst({
      where: { taskId },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      select: { id: true },
    });
    return newest?.id === id;
  }

  /** One page of the history of a task, newest first. `before` is the `next` of a page. */
  async list(userId: string, taskId: string, before?: string): Promise<TaskHistoryPage> {
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, deletedAt: null },
      select: { projectId: true },
    });
    if (!task) throw new ApiError(404, "NOT_FOUND", "Task not found");
    // Readable through its own project or a further one (A17).
    const placedIn = await this.prisma.taskPlacement.findMany({
      where: { taskId, project: { deletedAt: null, archivedAt: null } },
      select: { projectId: true },
    });
    await this.projects.requireTaskRole(
      userId,
      task.projectId,
      placedIn.map((entry) => entry.projectId),
      "READ",
    );
    const cursor = before ? parseCursor(before) : null;
    const rows = await this.prisma.taskEvent.findMany({
      where: {
        taskId,
        ...(cursor
          ? {
              OR: [
                { updatedAt: { lt: cursor.at } },
                { updatedAt: cursor.at, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      take: HISTORY_PAGE + 1,
      include: { actor: { select: { id: true, name: true, initials: true } } },
    });
    const page = rows.slice(0, HISTORY_PAGE);
    const where = this.projects.accessibleWhere(userId);
    const named = await historyNamer(this.prisma, where, page);
    const readable = await fieldEntriesReadable(this.prisma, where, page);
    const viaOf = await viaNamer(this.prisma, where, page);
    const entries: TaskHistoryEntry[] = page.filter(readable).map((row) => ({
      id: row.id,
      at: row.updatedAt.toISOString(),
      actor: row.actor,
      kind: row.kind,
      field: (row.field as TaskEventField | null) ?? null,
      before: named(row, row.before as TaskEventValue),
      after: named(row, row.after as TaskEventValue),
      batch: row.batchId !== null,
      via: viaOf(row.via),
    }));
    const last = page.at(-1);
    return {
      entries,
      next:
        rows.length > HISTORY_PAGE && last ? `${last.updatedAt.toISOString()}_${last.id}` : null,
    };
  }
}

/**
 * Which entries of the history the reader may read as far as own fields go (A15, A17): a
 * change of an own field names the field and its value, so only for readers of its project.
 * A field that is gone counts as one of the project the entry names, else of the project the
 * entry was written in. Used by the
 * history of a task and by the information about a user's data.
 * @param where the projects the reader may read (ProjectsService.accessibleWhere)
 */
export async function fieldEntriesReadable(
  db: Pick<Db, "project" | "projectField">,
  where: Prisma.ProjectWhereInput,
  rows: readonly { field: string | null; projectId: string; after: Prisma.JsonValue }[],
): Promise<(row: { field: string | null; projectId: string; after: Prisma.JsonValue }) => boolean> {
  const fieldIds = [
    ...new Set(
      rows.flatMap((row) => {
        const id = row.field === "field" ? fieldIdOf(row.after) : undefined;
        return typeof id === "string" ? [id] : [];
      }),
    ),
  ];
  const fieldProject = new Map<string, string>();
  for (let start = 0; start < fieldIds.length; start += NAMER_CHUNK) {
    const found = await db.projectField.findMany({
      where: { id: { in: fieldIds.slice(start, start + NAMER_CHUNK) } },
      select: { id: true, projectId: true },
    });
    for (const field of found) fieldProject.set(field.id, field.projectId);
  }
  const asked = (row: { field: string | null; projectId: string; after: Prisma.JsonValue }) => {
    const id = fieldIdOf(row.after);
    const stored = (row.after as Record<string, unknown> | null)?.["projectId"];
    return (
      (typeof id === "string" ? fieldProject.get(id) : undefined) ??
      (typeof stored === "string" ? stored : undefined) ??
      row.projectId
    );
  };
  const projectIds = [
    ...new Set(rows.flatMap((row) => (row.field === "field" ? [asked(row)] : []))),
  ];
  const seen = new Set<string>();
  for (let start = 0; start < projectIds.length; start += NAMER_CHUNK) {
    const found = await db.project.findMany({
      where: { AND: [where, { id: { in: projectIds.slice(start, start + NAMER_CHUNK) } }] },
      select: { id: true },
    });
    for (const project of found) seen.add(project.id);
  }
  return (row) => row.field !== "field" || seen.has(asked(row));
}

/**
 * Names the button, rule or form of entries of the history (E3, E4, E5) for readers of its
 * project; others learn only that one made the change. Used by the history of a task and by
 * the information about a user's data.
 * @param where the projects the reader may read (ProjectsService.accessibleWhere)
 */
export async function viaNamer(
  db: Pick<Db, "project">,
  where: Prisma.ProjectWhereInput,
  rows: readonly { via: Prisma.JsonValue }[],
): Promise<(via: Prisma.JsonValue) => TaskEventVia | null> {
  const projectIds = [
    ...new Set(
      rows.flatMap((row) => {
        const via = storedVia(row.via);
        return via ? [via.projectId] : [];
      }),
    ),
  ];
  const seen = new Set<string>();
  for (let start = 0; start < projectIds.length; start += NAMER_CHUNK) {
    const found = await db.project.findMany({
      where: { AND: [where, { id: { in: projectIds.slice(start, start + NAMER_CHUNK) } }] },
      select: { id: true },
    });
    for (const project of found) seen.add(project.id);
  }
  return (value) => {
    const via = storedVia(value);
    if (!via) return null;
    return { kind: via.kind, name: seen.has(via.projectId) ? via.name : null };
  };
}

/** The stored `{ kind, name, projectId }` of an entry, or null. */
function storedVia(value: Prisma.JsonValue): EventVia | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const { kind, name, projectId } = value as Record<string, unknown>;
  if (
    typeof kind !== "string" ||
    !(TASK_EVENT_VIA_KINDS as readonly string[]).includes(kind) ||
    typeof name !== "string" ||
    typeof projectId !== "string"
  ) {
    return null;
  }
  return { kind: kind as TaskEventViaKind, name, projectId };
}

/** Ids per query: far below the limit of PostgreSQL for parameters. */
const NAMER_CHUNK = 5000;

/**
 * Names projects and tasks in entries of the history as far as the reader sees them now
 * (spec 4.1): a value `{ projectId }` becomes `{ id, name }`, `{ taskId }` becomes
 * `{ id, title }`; what the reader does not see becomes null for both. A new place on the
 * board names its column, its id and the place only when the reader sees the project the entry
 * was written in, else only `reordered` when the card stayed in its column: a task that moved on keeps the places of its earlier project, a task in a
 * further project its place in the own one (A17). Used by the history of a task
 * and by the information about a user's data.
 * @param where the projects the reader may read (ProjectsService.accessibleWhere)
 */
export async function historyNamer(
  db: Pick<Db, "project" | "task">,
  where: Prisma.ProjectWhereInput,
  rows: readonly {
    kind: TaskEventKind;
    projectId: string;
    before: Prisma.JsonValue;
    after: Prisma.JsonValue;
  }[],
) {
  const ids = (key: "projectId" | "taskId") =>
    rows.flatMap((row) =>
      [row.before, row.after].flatMap((value) => {
        const id = (value as Record<string, unknown> | null)?.[key];
        return typeof id === "string" ? [id] : [];
      }),
    );
  const projectIds = [
    ...new Set([
      ...ids("projectId"),
      ...rows.flatMap((row) => (row.kind === "PLACED" ? [row.projectId] : [])),
    ]),
  ];
  const taskIds = [...new Set(ids("taskId"))];
  const projectName = new Map<string, string>();
  const taskTitle = new Map<string, string>();
  for (let start = 0; start < projectIds.length; start += NAMER_CHUNK) {
    const found = await db.project.findMany({
      where: { AND: [where, { id: { in: projectIds.slice(start, start + NAMER_CHUNK) } }] },
      select: { id: true, name: true },
    });
    for (const project of found) projectName.set(project.id, project.name);
  }
  for (let start = 0; start < taskIds.length; start += NAMER_CHUNK) {
    const found = await db.task.findMany({
      where: {
        id: { in: taskIds.slice(start, start + NAMER_CHUNK) },
        deletedAt: null,
        project: where,
      },
      select: { id: true, title: true },
    });
    for (const task of found) taskTitle.set(task.id, task.title);
  }
  return (
    entry: {
      kind: TaskEventKind;
      projectId: string;
      before: Prisma.JsonValue;
      after: Prisma.JsonValue;
    },
    value: TaskEventValue,
  ): TaskEventValue => {
    const { kind, projectId: writtenIn } = entry;
    if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
    const record = value as Record<string, TaskEventValue>;
    // Nothing of a board the reader does not see: no column, its id or the place (A17); only
    // whether the card stayed in its column.
    if (kind === "PLACED" && !projectName.has(writtenIn)) {
      const columnOf = (place: Prisma.JsonValue) =>
        (place as Record<string, unknown> | null)?.["columnId"];
      const stayed = columnOf(entry.before) === columnOf(entry.after);
      return {
        column: null,
        columnId: null,
        position: null,
        ...(stayed ? { reordered: true } : {}),
      };
    }
    // The project of an own field decides who reads the entry (A17); it is not shown.
    if (kind === "CHANGED" && typeof record["fieldId"] === "string") {
      return Object.fromEntries(Object.entries(record).filter(([key]) => key !== "projectId"));
    }
    const { projectId, taskId, ...rest } = record;
    if (kind === "MOVED" && typeof projectId === "string") {
      const name = projectName.get(projectId);
      return name === undefined ? { id: null, name: null } : { id: projectId, name };
    }
    if (NAMES_TASK[kind] && typeof taskId === "string") {
      const title = taskTitle.get(taskId);
      return {
        ...rest,
        ...(title === undefined ? { id: null, title: null } : { id: taskId, title }),
      };
    }
    return value;
  };
}

function parseCursor(value: string): { at: Date; id: string } {
  const [at = "", id = ""] = value.split("_");
  const date = new Date(at);
  if (Number.isNaN(date.getTime()) || !/^[0-9a-f-]{36}$/.test(id)) {
    throw new ApiError(400, "INVALID_INPUT", "Unknown place in the history");
  }
  return { at: date, id };
}

/** The id of the own field an entry of the history is about (A15). */
function fieldIdOf(value: unknown): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)["fieldId"]
    : undefined;
}
