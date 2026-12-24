import {
  type AutomationAction,
  automationActionsSchema,
  type CreateRuleRequest,
  type ProjectRuleInfo,
  RULE_ACTIONS_MAX,
  RULE_ERROR_REASONS,
  ruleFeedsItself,
  type RuleLastError,
  type RuleTrigger,
  ruleTriggerSchema,
  RULES_PER_PROJECT,
  type UpdateRuleRequest,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";
import { z } from "zod";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { checkAgainstProject } from "./project-check.js";
import { type RuleSaver, savedNow } from "./rule-saver.js";

type Db = Prisma.TransactionClient | PrismaService;

/** One answer for "no such rule" and "a rule you may not know about". */
const NOT_FOUND = "Rule not found";

const actionsSchema = automationActionsSchema(RULE_ACTIONS_MAX);
const lastErrorSchema = z.object({
  kind: z.string().nullable(),
  reason: z.enum(RULE_ERROR_REASONS),
});

/** The trigger as stored; null for a row the schema does not know any more. */
export function triggerOf(value: Prisma.JsonValue): RuleTrigger | null {
  const parsed = ruleTriggerSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The actions as stored; a row the schema does not know any more has none. */
export function actionsOf(value: Prisma.JsonValue): AutomationAction[] {
  const parsed = actionsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

interface RuleRow {
  readonly id: string;
  readonly projectId: string;
  readonly name: string;
  readonly trigger: Prisma.JsonValue;
  readonly actions: Prisma.JsonValue;
  readonly enabled: boolean;
  readonly lastError: Prisma.JsonValue;
  readonly lastErrorAt: Date | null;
}

function infoOf(rule: RuleRow): ProjectRuleInfo | null {
  const trigger = triggerOf(rule.trigger);
  if (!trigger) return null;
  const error = lastErrorSchema.safeParse(rule.lastError);
  const lastError: RuleLastError | null =
    error.success && rule.lastErrorAt
      ? {
          kind: (error.data.kind as RuleLastError["kind"]) ?? null,
          reason: error.data.reason,
          at: rule.lastErrorAt.toISOString(),
        }
      : null;
  return {
    id: rule.id,
    projectId: rule.projectId,
    name: rule.name,
    trigger,
    actions: actionsOf(rule.actions),
    enabled: rule.enabled,
    lastError,
  };
}

/**
 * Rules of a project (E3, spec 4.20): who reads the project reads its rules; who may
 * edit it adds, changes, switches and deletes them, as with buttons. At most 20 per project; not
 * in the inbox. A rule that would only set itself off again is refused (RULE_LOOP).
 */
@Injectable()
export class RulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly live: LiveEventsService,
  ) {}

  async list(userId: string, projectId: string): Promise<ProjectRuleInfo[]> {
    await this.projects.requireRole(userId, projectId, "READ");
    return this.listOf(this.prisma, projectId);
  }

  /** The rules of a project in their order. */
  async listOf(db: Db, projectId: string): Promise<ProjectRuleInfo[]> {
    const rules = await db.projectRule.findMany({
      where: { projectId },
      orderBy: [{ position: "asc" }, { id: "asc" }],
    });
    return rules.flatMap((rule) => {
      const info = infoOf(rule);
      return info ? [info] : [];
    });
  }

  async create(
    user: RuleSaver,
    projectId: string,
    input: CreateRuleRequest,
  ): Promise<ProjectRuleInfo[]> {
    await this.projects.requireRole(user.id, projectId, "EDIT");
    await this.check(projectId, input.trigger, input.actions);
    const list = await this.prisma.$transaction(async (tx) => {
      // The inbox has no rules; the lock makes two new rules at once count right.
      const [project] = await tx.$queryRaw<{ kind: string }[]>`
        SELECT kind::text FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;
      if (project?.kind === "INBOX") {
        throw new ApiError(400, "INBOX_FIXED", "The inbox has no rules");
      }
      const rules = await tx.projectRule.findMany({
        where: { projectId },
        select: { position: true },
      });
      if (rules.length >= RULES_PER_PROJECT) {
        throw new ApiError(409, "TOO_MANY_RULES", "A project has at most 20 rules");
      }
      await tx.projectRule.create({
        data: {
          projectId,
          name: input.name,
          trigger: input.trigger,
          actions: input.actions,
          enabled: input.enabled ?? true,
          position: Math.max(-1, ...rules.map((rule) => rule.position)) + 1,
          ...savedNow(user),
        },
      });
      return this.listOf(tx, projectId);
    });
    this.live.project(projectId);
    return list;
  }

  async update(
    user: RuleSaver,
    ruleId: string,
    input: UpdateRuleRequest,
  ): Promise<ProjectRuleInfo[]> {
    const rule = await this.find(user.id, ruleId);
    const changesWhat = input.trigger !== undefined || input.actions !== undefined;
    if (changesWhat) {
      const trigger = input.trigger ?? triggerOf(rule.trigger);
      if (!trigger) throw new ApiError(400, "INVALID_INPUT", "The rule needs a trigger");
      await this.check(rule.projectId, trigger, input.actions ?? actionsOf(rule.actions));
    }
    // A rule by time (E6) acts as who saved it last. Switched on again, or with a new trigger,
    // it looks from now on; what lay in between is over.
    const { savedById, timeCheckedOn } = savedNow(user);
    const anew = input.trigger !== undefined || (input.enabled === true && !rule.enabled);
    await this.prisma.projectRule.update({
      where: { id: ruleId },
      data: {
        savedById,
        ...(anew ? { timeCheckedOn } : {}),
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.trigger === undefined ? {} : { trigger: input.trigger }),
        ...(input.actions === undefined ? {} : { actions: input.actions }),
        ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
        // A rule that says something else starts without the failure of the old one.
        ...(changesWhat ? { lastError: Prisma.DbNull, lastErrorAt: null } : {}),
      },
    });
    this.live.project(rule.projectId);
    return this.listOf(this.prisma, rule.projectId);
  }

  async remove(userId: string, ruleId: string): Promise<void> {
    const rule = await this.find(userId, ruleId);
    await this.prisma.projectRule.delete({ where: { id: ruleId } });
    this.live.project(rule.projectId);
  }

  /** Trigger and actions must fit the project, and the actions must not feed the trigger. */
  private async check(
    projectId: string,
    trigger: RuleTrigger,
    actions: readonly AutomationAction[],
  ): Promise<void> {
    if (ruleFeedsItself(trigger, actions)) {
      throw new ApiError(400, "RULE_LOOP", "An action of the rule would set the rule off again");
    }
    await checkAgainstProject(this.prisma, this.projects, projectId, actions, trigger);
  }

  /** A rule the user may change, by its project; a stranger finds nothing. */
  private async find(userId: string, ruleId: string) {
    const rule = await this.prisma.projectRule.findUnique({ where: { id: ruleId } });
    if (!rule) throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    await this.projects.requireRole(userId, rule.projectId, "EDIT", NOT_FOUND);
    return rule;
  }
}
