import type { WebhookEvent } from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import type { Prisma } from "../generated/prisma/client.js";
import { projectAccessibleWhere } from "../projects/project-access.js";
import { QueueService } from "../queue/queue.service.js";
import type { NewEvent } from "../tasks/history.service.js";
import { WebhookSettingsService } from "./webhook-settings.service.js";

/** Name of the job that sends webhook events. */
export const WEBHOOK_DELIVERIES_JOB = "webhook-deliveries";

type Db = Prisma.TransactionClient;

/** The fields whose change is a "task.changed": due date, people, title. */
const CHANGED_FIELDS = new Set(["due", "assignees", "title"]);

/**
 * The event of a webhook for an entry of the history (A12), or null: what a receiver needs to
 * know, not every detail. A new place in the same column is no event.
 */
export function webhookEventOf(event: NewEvent): WebhookEvent | null {
  switch (event.kind) {
    case "CREATED":
      return "task.created";
    case "DONE":
      return "task.done";
    case "REOPENED":
      return "task.reopened";
    case "MOVED":
      return "task.moved";
    case "TRASHED":
      return "task.trashed";
    case "RESTORED":
      return "task.restored";
    case "COMMENT_ADDED":
      return "comment.created";
    // The new task of a repeating series: a task that is new.
    case "NEXT_IN_SERIES":
      return "task.created";
    // The deputy becomes one of the people of the task (K16).
    case "HANDED_OVER":
      return "task.changed";
    // Merging (K15): the source (it names its target in `after`) is done and archived; the
    // target took over title, due date and people.
    case "MERGED":
      return event.after !== undefined && event.after !== null ? "task.done" : "task.changed";
    case "CHANGED":
      return event.field && CHANGED_FIELDS.has(event.field) ? "task.changed" : null;
    case "PLACED": {
      const column = (value: unknown) =>
        value && typeof value === "object" && "columnId" in value ? value.columnId : null;
      return column(event.before) !== column(event.after) ? "task.column" : null;
    }
    default:
      return null;
  }
}

/**
 * Writes the deliveries of webhook events (F5) in the transaction of the change: either the
 * change and its deliveries are saved, or neither. Whether the owner may see the task is
 * checked when sending, so that the rights of that moment apply.
 */
@Injectable()
export class WebhookEvents {
  constructor(
    private readonly settings: WebhookSettingsService,
    private readonly queue: QueueService,
  ) {}

  /** For the entries of the history of one change. */
  async fromHistory(db: Db, events: readonly NewEvent[], now = new Date()): Promise<void> {
    // After a move the task lies in the new project: the events of that change belong there
    // (the history files them under the project it came from).
    const movedTo = new Map<string, string>();
    for (const event of events) {
      const after = event.after;
      if (event.kind === "MOVED" && after && typeof after === "object" && !Array.isArray(after)) {
        const to = (after as { projectId?: unknown }).projectId;
        if (typeof to === "string") movedTo.set(event.taskId, to);
      }
    }
    const wanted = events.flatMap((event) => {
      const kind = webhookEventOf(event);
      return kind ? [{ ...event, event: kind }] : [];
    });
    await this.add(
      db,
      wanted.map((entry) => ({
        event: entry.event,
        taskId: entry.taskId,
        projectId: movedTo.get(entry.taskId) ?? entry.projectId,
        actorId: entry.actorId,
      })),
      now,
    );
  }

  /** A new project, made by hand, as a copy, from a template, a draft or an import. */
  async projectCreated(
    db: Db,
    projectId: string,
    actorId: string,
    now = new Date(),
  ): Promise<void> {
    await this.add(db, [{ event: "project.created", taskId: null, projectId, actorId }], now);
  }

  private async add(
    db: Db,
    entries: readonly {
      event: WebhookEvent;
      taskId: string | null;
      projectId: string;
      actorId: string | null;
    }[],
    now: Date,
  ): Promise<void> {
    if (entries.length === 0) return;
    // A task stands in further projects too (A17): their webhooks hear of it as well, each with
    // the project it belongs to, never with another one.
    const taskIds = [...new Set(entries.flatMap((entry) => (entry.taskId ? [entry.taskId] : [])))];
    const placed =
      taskIds.length === 0
        ? []
        : await db.taskPlacement.findMany({
            where: { taskId: { in: taskIds }, project: { deletedAt: null, archivedAt: null } },
            select: { taskId: true, projectId: true },
          });
    const all = [
      ...entries,
      ...entries.flatMap((entry) =>
        placed
          .filter((place) => place.taskId === entry.taskId && place.projectId !== entry.projectId)
          .map((place) => ({ ...entry, projectId: place.projectId })),
      ),
    ];
    const projectIds = [...new Set(all.map((entry) => entry.projectId))];
    const found = await db.webhook.findMany({
      where: {
        active: true,
        disabledAt: null,
        owner: { disabledAt: null },
        events: { hasSome: [...new Set(entries.map((entry) => entry.event))] },
        OR: [{ projectId: null }, { projectId: { in: projectIds } }],
      },
      select: { id: true, ownerId: true, projectId: true, events: true },
    });
    if (found.length === 0) return;
    if (!(await this.settings.get(db)).enabled) return;
    // Keeps these webhooks from being deleted until the change commits; one deleted a moment
    // ago is left out instead of failing the change on its foreign key.
    const locked = await db.$queryRaw<{ id: string }[]>`
      SELECT id FROM webhooks WHERE id = ANY(${found.map((hook) => hook.id)}::uuid[])
      FOR KEY SHARE`;
    const kept = new Set(locked.map((row) => row.id));
    const hooks = found.filter((hook) => kept.has(hook.id));
    // Only what the owner sees now: a webhook never learns of other projects, not even that
    // something happened there. Sending checks again, with the rights of that moment.
    const sees = new Set<string>();
    for (const ownerId of new Set(hooks.map((hook) => hook.ownerId))) {
      const visible = await db.project.findMany({
        where: { AND: [{ id: { in: projectIds } }, projectAccessibleWhere(ownerId)] },
        select: { id: true },
      });
      for (const project of visible) sees.add(`${ownerId}:${project.id}`);
    }
    // A webhook for all projects hears of a change once: through the first project of the task
    // its owner sees, its own project first.
    const once = new Set<string>();
    const first = (hookId: string, entry: (typeof all)[number]) => {
      const key = `${hookId}:${entry.event}:${entry.taskId ?? `project:${entry.projectId}`}`;
      if (once.has(key)) return false;
      once.add(key);
      return true;
    };
    const rows = hooks.flatMap((hook) =>
      all
        .filter(
          (entry) =>
            hook.events.includes(entry.event) &&
            (hook.projectId === null || hook.projectId === entry.projectId) &&
            sees.has(`${hook.ownerId}:${entry.projectId}`) &&
            first(hook.id, entry),
        )
        .map((entry) => ({
          webhookId: hook.id,
          event: entry.event,
          taskId: entry.taskId,
          projectId: entry.projectId,
          actorId: entry.actorId,
          occurredAt: now,
          nextAt: now,
        })),
    );
    if (rows.length === 0) return;
    await db.webhookDelivery.createMany({ data: rows });
    // Soon after the change has committed (a second later); the job of every minute catches
    // up when all of this fails.
    setTimeout(() => {
      this.queue.nudge(WEBHOOK_DELIVERIES_JOB);
    }, 1000).unref();
  }
}
