import {
  addDays,
  dateInZone,
  isoWeekday,
  isTimeTrigger,
  RULE_CHECK_HOUR,
  RULE_TASKS_PER_DAY,
  RULE_TIME_TRIGGERS,
  type RuleErrorReason,
  type RuleTimeTrigger,
  timeInZone,
} from "@hakerl/shared";
import { Injectable, Logger } from "@nestjs/common";
import { randomUUID } from "node:crypto";

import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { QueueService } from "../queue/queue.service.js";
import { storedTrigger } from "./carry.js";
import { RULE_RUNS_JOB } from "./rule-events.js";

const day = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (value: string) => new Date(`${value}T00:00:00.000Z`);

/** A task a rule takes up, and why just now: the rule runs once for each occasion. */
interface Found {
  readonly taskId: string;
  readonly occasion: string;
}

interface Rule {
  readonly id: string;
  readonly projectId: string;
  readonly trigger: Prisma.JsonValue;
  readonly savedById: string | null;
  readonly timeCheckedOn: Date | null;
  readonly lastError: Prisma.JsonValue;
}

const reasonOf = (error: Prisma.JsonValue): unknown =>
  error && typeof error === "object" && "reason" in error ? error["reason"] : null;

/**
 * The day of this week's run, or null: the weekday of the rule, when it lies after the last
 * day looked at. A day the server slept through is made up for.
 */
export function weekOf(weekday: number, today: string, checked: string | null): string | null {
  const date = addDays(today, -((isoWeekday(today) - weekday + 7) % 7));
  return date > (checked ?? addDays(today, -1)) ? date : null;
}

/**
 * Looks once a day at the open tasks of projects with rules by time (E6, spec 4.20)
 * and notes a run for each task whose time has come; the job "rule-runs" carries the runs out
 * like those of a change. A rule acts as the person who saved it last, on that person's clocks
 * (from 06:00) and with that person's rights. It runs once per task and occasion: the date,
 * the last change by a person, or the week. At most RULE_TASKS_PER_DAY tasks per rule and day.
 *
 * The job comes every hour and takes the rules whose day has reached the hour and that were
 * not looked at yet, so a pause of the server only delays the look.
 */
@Injectable()
export class TimeRulesService {
  private readonly logger = new Logger(TimeRulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly live: LiveEventsService,
    private readonly queue: QueueService,
  ) {}

  /** @returns how many runs were noted */
  async check(now = new Date()): Promise<number> {
    const rules = await this.prisma.projectRule.findMany({
      where: {
        enabled: true,
        OR: RULE_TIME_TRIGGERS.map((kind) => ({ trigger: { path: ["kind"], equals: kind } })),
      },
      select: {
        id: true,
        projectId: true,
        trigger: true,
        savedById: true,
        timeCheckedOn: true,
        lastError: true,
        savedBy: { select: { timezone: true, disabledAt: true } },
      },
      orderBy: [{ projectId: "asc" }, { position: "asc" }],
    });
    let noted = 0;
    for (const { savedBy, ...rule } of rules) {
      const zone = savedBy?.timezone ?? "Europe/Vienna";
      const today = dateInZone(now, zone);
      if (Number(timeInZone(now, zone).slice(0, 2)) < RULE_CHECK_HOUR) continue;
      if (rule.timeCheckedOn && day(rule.timeCheckedOn) >= today) continue;
      try {
        noted += await this.look(rule, savedBy?.disabledAt === null, zone, today, now);
      } catch (error) {
        // One rule that fails does not hold up the others; it is looked at again next hour.
        this.logger.error(
          `Rule ${rule.id} could not be looked at and waits for the next run`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    if (noted > 0) this.queue.nudge(RULE_RUNS_JOB);
    return noted;
  }

  private async look(
    rule: Rule,
    saverActive: boolean,
    zone: string,
    today: string,
    now: Date,
  ): Promise<number> {
    const trigger = storedTrigger(rule.trigger);
    if (!trigger || !isTimeTrigger(trigger)) return 0;
    const active = await this.prisma.project.count({
      where: { id: rule.projectId, deletedAt: null, archivedAt: null },
    });
    const role =
      active > 0 && saverActive && rule.savedById
        ? await this.projects.roleOf(rule.savedById, rule.projectId)
        : null;
    const allowed = role === "OWNER" || role === "EDIT";

    const outcome = await this.prisma.$transaction(
      async (tx) => {
        // With several servers the row of the rule decides who looks at it on this day.
        const claimed = await tx.projectRule.updateMany({
          where: {
            id: rule.id,
            OR: [{ timeCheckedOn: null }, { timeCheckedOn: { lt: asDate(today) } }],
          },
          data: { timeCheckedOn: asDate(today) },
        });
        // In an archived or deleted project the rules rest.
        if (claimed.count === 0 || active === 0) return null;
        if (!allowed) return { runs: 0, reason: "NO_RIGHT" as const };

        const checked = rule.timeCheckedOn ? day(rule.timeCheckedOn) : null;
        const found = await this.find(tx, rule.projectId, trigger, zone, today, checked);
        const had = await tx.ruleOccasion.findMany({
          where: { ruleId: rule.id, taskId: { in: found.map((entry) => entry.taskId) } },
          select: { taskId: true, occasion: true },
        });
        const known = new Set(had.map((entry) => `${entry.taskId} ${entry.occasion}`));
        const fresh = found.filter((entry) => !known.has(`${entry.taskId} ${entry.occasion}`));
        const taken = fresh.slice(0, RULE_TASKS_PER_DAY);
        await tx.ruleOccasion.createMany({
          data: taken.map((entry) => ({ ruleId: rule.id, ...entry })),
          skipDuplicates: true,
        });
        const chain = randomUUID();
        await tx.ruleRun.createMany({
          data: taken.map((entry) => ({
            ruleId: rule.id,
            taskId: entry.taskId,
            actorId: rule.savedById,
            chain,
            depth: 1,
            createdAt: now,
          })),
        });
        return {
          runs: taken.length,
          reason: fresh.length > taken.length ? ("TOO_MANY" as const) : null,
        };
      },
      { timeout: 60_000 },
    );
    if (!outcome) return 0;
    await this.note(rule, outcome.reason);
    return outcome.runs;
  }

  /** The tasks whose time has come, the most pressing first. Only the home project counts. */
  private async find(
    tx: Prisma.TransactionClient,
    projectId: string,
    trigger: RuleTimeTrigger,
    zone: string,
    today: string,
    checked: string | null,
  ): Promise<Found[]> {
    const open = { projectId, done: false, deletedAt: null, archivedAt: null };
    switch (trigger.kind) {
      case "BEFORE_DATE": {
        const last = addDays(today, trigger.days);
        // A due moment is stored with its day in UTC; the day of the person can be one off.
        const range = { gte: asDate(addDays(today, -1)), lte: asDate(addDays(last, 1)) };
        const tasks = await tx.task.findMany({
          where: {
            ...open,
            ...(trigger.date === "DUE" ? { dueDate: range } : { deadline: range }),
          },
          select: { id: true, dueDate: true, dueAt: true, deadline: true },
          orderBy: [
            trigger.date === "DUE" ? { dueDate: "asc" } : { deadline: "asc" },
            { id: "asc" },
          ],
        });
        return tasks.flatMap((task) => {
          const stored = trigger.date === "DUE" ? task.dueDate : task.deadline;
          const date =
            trigger.date === "DUE" && task.dueAt
              ? dateInZone(task.dueAt, zone)
              : stored
                ? day(stored)
                : null;
          return date !== null && date >= today && date <= last
            ? [{ taskId: task.id, occasion: `${trigger.date}:${date}` }]
            : [];
        });
      }
      case "UNCHANGED": {
        // What a rule did does not count as a change: else a rule that comments would remind
        // again and again. A comment is an entry of the history too.
        const tasks = await tx.$queryRaw<{ id: string; changed: Date }[]>`
          SELECT t.id, GREATEST(t.created_at, MAX(e.updated_at)) AS changed
          FROM tasks t
          LEFT JOIN task_events e
            ON e.task_id = t.id AND (e.via IS NULL OR e.via->>'kind' <> 'RULE')
          WHERE t.project_id = ${projectId}::uuid
            AND NOT t.done AND t.deleted_at IS NULL AND t.archived_at IS NULL
            AND (${trigger.columnId}::uuid IS NULL OR t.column_id = ${trigger.columnId}::uuid)
          GROUP BY t.id
          ORDER BY changed, t.id`;
        const until = addDays(today, -trigger.days);
        return tasks
          .filter((task) => dateInZone(task.changed, zone) <= until)
          .map((task) => ({ taskId: task.id, occasion: `CHANGED:${task.changed.toISOString()}` }));
      }
      case "WEEKLY": {
        const date = weekOf(trigger.weekday, today, checked);
        if (date === null) return [];
        const tasks = await tx.task.findMany({
          where: {
            ...open,
            ...(trigger.columnId === null ? {} : { columnId: trigger.columnId }),
          },
          select: { id: true },
          orderBy: { id: "asc" },
        });
        return tasks.map((task) => ({ taskId: task.id, occasion: `WEEK:${date}` }));
      }
    }
  }

  /**
   * Notes why the rule could not do all it says today; when it could, away with what an earlier
   * look noted. What a single run could not do is noted by RuleRunsService.
   */
  private async note(rule: Rule, reason: RuleErrorReason | null): Promise<void> {
    const before = reasonOf(rule.lastError);
    if (reason === null && before !== "NO_RIGHT" && before !== "TOO_MANY") return;
    await this.prisma.projectRule.updateMany({
      where: { id: rule.id },
      data:
        reason === null
          ? { lastError: Prisma.DbNull, lastErrorAt: null }
          : { lastError: { kind: null, reason }, lastErrorAt: new Date() },
    });
    this.live.project(rule.projectId);
  }
}
