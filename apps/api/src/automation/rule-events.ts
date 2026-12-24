import { randomUUID } from "node:crypto";

import { RULE_CHAIN_DEPTH, type RuleTrigger, ruleTriggerSchema } from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import type { Prisma } from "../generated/prisma/client.js";
import { QueueService } from "../queue/queue.service.js";
import type { NewEvent } from "../tasks/history.service.js";

/** Name of the job that carries out the runs of rules. */
export const RULE_RUNS_JOB = "rule-runs";

type Db = Prisma.TransactionClient;

/** What a new task already has: it sets off the rules for it as well (E3). */
interface NewTask {
  readonly priority: string;
  readonly labelIds: readonly string[];
  readonly assigneeIds: readonly string[];
}

/** The ids in a value of the history that holds `{ id, name }` entries (labels, people). */
const idsOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap((entry: unknown) =>
        entry && typeof entry === "object" && "id" in entry && typeof entry.id === "string"
          ? [entry.id]
          : [],
      )
    : [];
const added = (event: NewEvent) => {
  const before = new Set(idsOf(event.before));
  return idsOf(event.after).filter((id) => !before.has(id));
};
const columnOf = (value: unknown) =>
  value && typeof value === "object" && "columnId" in value ? value.columnId : null;

/**
 * Whether an entry of the history sets off a trigger. A new task sets off "label set",
 * "assigned" and "priority set" too, when it has them from the start; the column a new task
 * lands in and a check-off are their own triggers (a card that goes to the done column by a
 * check-off is "checked off", not "moved").
 */
export function setsOff(trigger: RuleTrigger, event: NewEvent, created?: NewTask): boolean {
  switch (trigger.kind) {
    case "TASK_CREATED":
      return event.kind === "CREATED";
    case "CHECKED_OFF":
      return event.kind === "DONE";
    case "MOVED_TO_COLUMN":
      return (
        event.kind === "PLACED" &&
        columnOf(event.after) === trigger.columnId &&
        columnOf(event.before) !== trigger.columnId
      );
    case "LABEL_ADDED":
      if (event.kind === "CREATED") return created?.labelIds.includes(trigger.labelId) ?? false;
      return (
        event.kind === "CHANGED" &&
        event.field === "labels" &&
        added(event).includes(trigger.labelId)
      );
    case "ASSIGNED": {
      const people =
        event.kind === "CREATED"
          ? (created?.assigneeIds ?? [])
          : event.kind === "CHANGED" && event.field === "assignees"
            ? added(event)
            : [];
      return trigger.userId === null ? people.length > 0 : people.includes(trigger.userId);
    }
    case "PRIORITY_SET":
      if (event.kind === "CREATED") {
        return trigger.priority !== "NONE" && created?.priority === trigger.priority;
      }
      return (
        event.kind === "CHANGED" && event.field === "priority" && event.after === trigger.priority
      );
    // Set off by the clock (time-rules.service.ts), never by a change.
    case "BEFORE_DATE":
    case "UNCHANGED":
    case "WEEKLY":
      return false;
  }
}

/**
 * Notes the rules that a change sets off (E3, spec 4.20): one row in `rule_runs` per
 * rule and task, in the transaction of the change, so that either both are saved or neither.
 * Only rules of the task's home project count, and only changes by a person. The job
 * "rule-runs" carries them out a moment later.
 *
 * A change by hand, by a button or through the form starts a chain; what a rule does carries
 * its chain on, one deeper. A request through the form sets rules off as the person who set
 * the form up. A rule runs at most once per chain and task (the unique key), and
 * a chain ends after depth RULE_CHAIN_DEPTH.
 */
@Injectable()
export class RuleEvents {
  constructor(private readonly queue: QueueService) {}

  async fromHistory(db: Db, events: readonly NewEvent[], now = new Date()): Promise<void> {
    const people = events.filter((event) => event.actorId !== null);
    if (people.length === 0) return;
    const tasks = await db.task.findMany({
      where: { id: { in: [...new Set(people.map((event) => event.taskId))] } },
      select: { id: true, projectId: true },
    });
    const homeOf = new Map(tasks.map((task) => [task.id, task.projectId]));
    const rules = (
      await db.projectRule.findMany({
        where: { projectId: { in: [...new Set(homeOf.values())] }, enabled: true },
        select: { id: true, projectId: true, trigger: true },
      })
    ).flatMap((rule) => {
      const trigger = ruleTriggerSchema.safeParse(rule.trigger);
      return trigger.success ? [{ ...rule, trigger: trigger.data }] : [];
    });
    if (rules.length === 0) return;
    const created = await this.newTasks(
      db,
      people.filter((event) => event.kind === "CREATED").map((event) => event.taskId),
    );
    const fresh = randomUUID();
    const rows = people.flatMap((event) => {
      const rule = event.via?.kind === "RULE" ? event.via : undefined;
      const depth = rule ? (rule.depth ?? RULE_CHAIN_DEPTH) + 1 : 1;
      if (depth > RULE_CHAIN_DEPTH) return [];
      const chain = rule?.chain ?? fresh;
      const home = homeOf.get(event.taskId);
      return rules
        .filter(
          (entry) =>
            entry.projectId === home && setsOff(entry.trigger, event, created.get(event.taskId)),
        )
        .map((entry) => ({
          ruleId: entry.id,
          taskId: event.taskId,
          actorId: event.via?.rulesActAs === undefined ? event.actorId : event.via.rulesActAs,
          chain,
          depth,
          createdAt: now,
        }));
    });
    if (rows.length === 0) return;
    // A rule that ran in this chain at this task already is left out.
    await db.ruleRun.createMany({ data: rows, skipDuplicates: true });
    // Soon after the change has committed (a second later); the job of every minute catches
    // up when this fails.
    setTimeout(() => {
      this.queue.nudge(RULE_RUNS_JOB);
    }, 1000).unref();
  }

  private async newTasks(db: Db, taskIds: readonly string[]): Promise<Map<string, NewTask>> {
    if (taskIds.length === 0) return new Map();
    const tasks = await db.task.findMany({
      where: { id: { in: [...taskIds] } },
      select: {
        id: true,
        priority: true,
        labels: { select: { labelId: true } },
        assignees: { select: { userId: true } },
      },
    });
    return new Map(
      tasks.map((task) => [
        task.id,
        {
          priority: task.priority,
          labelIds: task.labels.map((entry) => entry.labelId),
          assigneeIds: task.assignees.map((entry) => entry.userId),
        },
      ]),
    );
  }
}
