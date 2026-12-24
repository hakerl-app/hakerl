import {
  type AutomationAction,
  automationActionsSchema,
  RULE_ACTIONS_MAX,
  RULE_RUNS_PER_MINUTE,
  type RuleErrorReason,
  type RuleTrigger,
  ruleTriggerSchema,
} from "@hakerl/shared";
import { Injectable, Logger } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { AutomationService } from "./automation.service.js";

/** The most runs one pass of the job carries out; the rest waits for the next pass. */
const RUNS_PER_PASS = 500;
/** A run taken this long ago and not done (the server stopped) is taken again. */
const STALE_MS = 5 * 60 * 1000;
/** Done runs are kept this long: the brake counts them, and they help to find faults. */
const KEEP_MS = 24 * 60 * 60 * 1000;

/** What a fault of a rule needs to know of it. */
interface Rule {
  readonly id: string;
  readonly projectId: string;
}

interface Due {
  readonly id: string;
  readonly ruleId: string;
  readonly taskId: string;
  readonly actorId: string | null;
  readonly chain: string;
  readonly depth: number;
}

/** What a pass of the job did. */
export interface RuleRunsPass {
  /** Runs whose actions were carried out, also in part. */
  readonly ran: number;
  /** Runs left out: the rule, the task or the trigger no longer there, or no right. */
  readonly left: number;
}

/** The task as a rule checks its trigger again. */
interface TaskNow {
  readonly projectId: string;
  readonly columnId: string;
  readonly done: boolean;
  readonly priority: string;
  readonly dueDate: Date | null;
  readonly deadline: Date | null;
  readonly labels: readonly { labelId: string }[];
  readonly assignees: readonly { userId: string }[];
}

/** That a rule by time left some tasks stays until its next look (time-rules.service.ts). */
const leftSome = (error: Prisma.JsonValue) =>
  error !== null &&
  typeof error === "object" &&
  "reason" in error &&
  error["reason"] === "TOO_MANY";

/** Whether the trigger still holds for the task as it is now. */
export function stillHolds(trigger: RuleTrigger, task: TaskNow): boolean {
  switch (trigger.kind) {
    case "TASK_CREATED":
      return true;
    case "LABEL_ADDED":
      return task.labels.some((entry) => entry.labelId === trigger.labelId);
    case "ASSIGNED":
      return trigger.userId === null
        ? task.assignees.length > 0
        : task.assignees.some((entry) => entry.userId === trigger.userId);
    case "MOVED_TO_COLUMN":
      return task.columnId === trigger.columnId;
    case "CHECKED_OFF":
      return task.done;
    case "PRIORITY_SET":
      return task.priority === trigger.priority;
    case "BEFORE_DATE":
      return !task.done && (trigger.date === "DUE" ? task.dueDate : task.deadline) !== null;
    case "UNCHANGED":
    case "WEEKLY":
      return !task.done && (trigger.columnId === null || task.columnId === trigger.columnId);
  }
}

/**
 * Carries out the runs of rules (E3, spec 4.20) that RuleEvents noted, one after the
 * other in the order they came, so that the runs of one task keep their order. Each run reads
 * the task anew: when it is gone, lies in another project or the trigger no longer holds (the
 * label taken off again), the run is left out without a word. Otherwise the actions run through
 * the AutomationService as the person whose change set the rule off, with that person's rights
 * in the rule's project and never more. What an action could not do, or why the whole rule
 * could not run, goes into `last_error` of the rule; a run that did everything clears it.
 */
@Injectable()
export class RuleRunsService {
  private readonly logger = new Logger(RuleRunsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly automation: AutomationService,
    private readonly projects: ProjectsService,
    private readonly live: LiveEventsService,
  ) {}

  /** One pass: the runs that are due, then away with old ones. */
  async run(): Promise<RuleRunsPass> {
    let ran = 0;
    let left = 0;
    for (let count = 0; count < RUNS_PER_PASS; count += 1) {
      const due = await this.take();
      if (!due) break;
      if (await this.carryOut(due)) ran += 1;
      else left += 1;
    }
    await this.prisma.ruleRun.deleteMany({
      where: { doneAt: { lt: new Date(Date.now() - KEEP_MS) } },
    });
    return { ran, left };
  }

  /** The next run that is due, marked as taken; the first that came, by rule order within. */
  private async take(): Promise<Due | null> {
    const rows = await this.prisma.$queryRaw<
      {
        id: string;
        rule_id: string;
        task_id: string;
        actor_id: string | null;
        chain: string;
        depth: number;
      }[]
    >`
      UPDATE rule_runs SET started_at = now()
      WHERE id = (
        SELECT r.id FROM rule_runs r JOIN project_rules p ON p.id = r.rule_id
        WHERE r.done_at IS NULL
          AND (r.started_at IS NULL OR r.started_at < ${new Date(Date.now() - STALE_MS)})
        ORDER BY r.created_at, p.position, r.id
        LIMIT 1
        FOR UPDATE OF r SKIP LOCKED
      )
      RETURNING id, rule_id, task_id, actor_id, chain, depth`;
    const row = rows[0];
    return row
      ? {
          id: row.id,
          ruleId: row.rule_id,
          taskId: row.task_id,
          actorId: row.actor_id,
          chain: row.chain,
          depth: row.depth,
        }
      : null;
  }

  /** Carries out one run; true when its actions ran. */
  private async carryOut(due: Due): Promise<boolean> {
    const rule = await this.prisma.projectRule.findUnique({ where: { id: due.ruleId } });
    const trigger = ruleTriggerSchema.safeParse(rule?.trigger);
    const actions = automationActionsSchema(RULE_ACTIONS_MAX).safeParse(rule?.actions);
    if (!rule?.enabled || !trigger.success || !actions.success) return this.done(due, false);
    const task = await this.prisma.task.findFirst({
      where: { id: due.taskId, deletedAt: null },
      select: {
        projectId: true,
        columnId: true,
        done: true,
        priority: true,
        dueDate: true,
        deadline: true,
        labels: { select: { labelId: true } },
        assignees: { select: { userId: true } },
      },
    });
    // Gone, moved to another project, or the change taken back meanwhile.
    if (task?.projectId !== rule.projectId || !stillHolds(trigger.data, task)) {
      return this.done(due, false);
    }
    // In an archived or deleted project the rules rest.
    const active = await this.prisma.project.count({
      where: { id: rule.projectId, deletedAt: null, archivedAt: null },
    });
    if (active === 0) return this.done(due, false);

    // The person whose change set the rule off must still be able to edit in its project:
    // not only through a further project the task stands in (A17).
    const actor = due.actorId
      ? await this.prisma.user.findFirst({
          where: { id: due.actorId, disabledAt: null },
          select: { id: true, timezone: true },
        })
      : null;
    const role = actor ? await this.projects.roleOf(actor.id, rule.projectId) : null;
    if (!actor || (role !== "OWNER" && role !== "EDIT")) {
      await this.failed(rule, null, "NO_RIGHT");
      return this.done(due, false);
    }
    // The brake: at most so many runs at one task within a minute.
    const recent = await this.prisma.ruleRun.count({
      where: { taskId: due.taskId, ran: true, doneAt: { gte: new Date(Date.now() - 60_000) } },
    });
    if (recent >= RULE_RUNS_PER_MINUTE) {
      await this.failed(rule, null, "TOO_OFTEN");
      return this.done(due, false);
    }

    try {
      const outcome = await this.automation.run(actor, due.taskId, actions.data, {
        projectId: rule.projectId,
        via: {
          kind: "RULE",
          name: rule.name,
          projectId: rule.projectId,
          chain: due.chain,
          depth: due.depth,
        },
      });
      const skipped = outcome.results.find((result) => result.skipped !== null);
      if (skipped?.skipped) await this.failed(rule, skipped.kind, skipped.skipped);
      else if (rule.lastError !== null && !leftSome(rule.lastError)) await this.cleared(rule);
      return await this.done(due, true);
    } catch (error) {
      if (error instanceof ApiError && [403, 404].includes(error.getStatus())) {
        await this.failed(rule, null, "NO_RIGHT");
      } else {
        // Not to be tried again and again: the run is done, the fault is in the log.
        this.logger.warn(
          `Rule ${rule.id} at task ${due.taskId} failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
      return this.done(due, false);
    }
  }

  private async done(due: Due, ran: boolean): Promise<boolean> {
    await this.prisma.ruleRun.update({
      where: { id: due.id },
      data: { doneAt: new Date(), ran },
    });
    return ran;
  }

  /**
   * Notes why the rule did not do all it says; a rule deleted meanwhile is left alone. The
   * settings of the project show it without a reload.
   */
  private async failed(
    rule: Rule,
    kind: AutomationAction["kind"] | null,
    reason: RuleErrorReason,
  ): Promise<void> {
    await this.prisma.projectRule.updateMany({
      where: { id: rule.id },
      data: { lastError: { kind, reason }, lastErrorAt: new Date() },
    });
    this.live.project(rule.projectId);
  }

  private async cleared(rule: Rule): Promise<void> {
    await this.prisma.projectRule.updateMany({
      where: { id: rule.id },
      data: { lastError: Prisma.DbNull, lastErrorAt: null },
    });
    this.live.project(rule.projectId);
  }
}
