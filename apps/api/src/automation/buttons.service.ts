import {
  type AutomationAction,
  AUTOMATION_ACTIONS_MAX,
  automationActionsSchema,
  BUTTONS_PER_PROJECT,
  type ButtonRunResult,
  type ButtonUndo,
  type CreateButtonRequest,
  type ProjectButtonInfo,
  type TaskDetails,
  type UpdateButtonRequest,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { type Actor, TasksService } from "../tasks/tasks.service.js";
import { AutomationService } from "./automation.service.js";
import { checkAgainstProject } from "./project-check.js";

type Db = Prisma.TransactionClient | PrismaService;

/** One answer for "no such button" and "a button you may not know about". */
const NOT_FOUND = "Button not found";

const stepsSchema = automationActionsSchema(AUTOMATION_ACTIONS_MAX);

/** The steps as stored; a row the schema does not know any more has none. */
export function stepsOf(value: Prisma.JsonValue): AutomationAction[] {
  const parsed = stepsSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

/**
 * Buttons of a project (E4, spec 4.20): who reads the project reads its buttons and
 * may press them on a task they may edit; who may edit the project adds, changes, orders and
 * deletes them, as with own fields. At most ten per project; not in the inbox.
 */
@Injectable()
export class ButtonsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly tasks: TasksService,
    private readonly automation: AutomationService,
    private readonly live: LiveEventsService,
  ) {}

  async list(userId: string, projectId: string): Promise<ProjectButtonInfo[]> {
    await this.projects.requireRole(userId, projectId, "READ");
    return this.listOf(this.prisma, projectId);
  }

  /** The buttons of a project in their order. */
  async listOf(db: Db, projectId: string): Promise<ProjectButtonInfo[]> {
    const buttons = await db.projectButton.findMany({
      where: { projectId },
      orderBy: [{ position: "asc" }, { id: "asc" }],
    });
    return buttons.map((button) => ({
      id: button.id,
      projectId: button.projectId,
      name: button.name,
      steps: stepsOf(button.steps),
    }));
  }

  async create(
    userId: string,
    projectId: string,
    input: CreateButtonRequest,
  ): Promise<ProjectButtonInfo[]> {
    await this.projects.requireRole(userId, projectId, "EDIT");
    await checkAgainstProject(this.prisma, this.projects, projectId, input.steps);
    const list = await this.prisma.$transaction(async (tx) => {
      await this.lockProject(tx, projectId);
      const buttons = await tx.projectButton.findMany({
        where: { projectId },
        select: { position: true },
      });
      if (buttons.length >= BUTTONS_PER_PROJECT) {
        throw new ApiError(409, "TOO_MANY_BUTTONS", "A project has at most 10 buttons");
      }
      await tx.projectButton.create({
        data: {
          projectId,
          name: input.name,
          steps: input.steps,
          position: Math.max(-1, ...buttons.map((button) => button.position)) + 1,
        },
      });
      return this.listOf(tx, projectId);
    });
    this.live.project(projectId);
    return list;
  }

  async update(
    userId: string,
    buttonId: string,
    input: UpdateButtonRequest,
  ): Promise<ProjectButtonInfo[]> {
    const button = await this.find(userId, buttonId);
    if (input.steps) {
      await checkAgainstProject(this.prisma, this.projects, button.projectId, input.steps);
    }
    await this.prisma.projectButton.update({
      where: { id: buttonId },
      data: {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.steps === undefined ? {} : { steps: input.steps }),
      },
    });
    this.live.project(button.projectId);
    return this.listOf(this.prisma, button.projectId);
  }

  async remove(userId: string, buttonId: string): Promise<void> {
    const button = await this.find(userId, buttonId);
    await this.prisma.projectButton.delete({ where: { id: buttonId } });
    this.live.project(button.projectId);
  }

  /** A new order: every button of the project, each once. */
  async order(
    userId: string,
    projectId: string,
    ids: readonly string[],
  ): Promise<ProjectButtonInfo[]> {
    await this.projects.requireRole(userId, projectId, "EDIT");
    const list = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;
      const buttons = await tx.projectButton.findMany({
        where: { projectId },
        select: { id: true },
      });
      const all = new Set(buttons.map((button) => button.id));
      if (
        ids.length !== all.size ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !all.has(id))
      ) {
        throw new ApiError(400, "BUTTON_ORDER", "The order names every button of the project once");
      }
      for (const [position, id] of ids.entries()) {
        await tx.projectButton.update({ where: { id }, data: { position } });
      }
      return this.listOf(tx, projectId);
    });
    this.live.project(projectId);
    return list;
  }

  /**
   * Presses a button on a task: its steps run as one change with the user's rights. The
   * button belongs to a project the task stands in and the user sees, its own one or a further
   * one (A17); any other button is "not found".
   */
  async run(actor: Actor, taskId: string, buttonId: string): Promise<ButtonRunResult> {
    await this.tasks.requireAccess(actor.id, taskId, "READ");
    const button = await this.prisma.projectButton.findFirst({
      where: {
        id: buttonId,
        // The filter of access brings an OR of its own: both must hold.
        project: {
          AND: [
            this.projects.activeWhere(actor.id),
            { OR: [{ tasks: { some: { id: taskId } } }, { placements: { some: { taskId } } }] },
          ],
        },
      },
    });
    if (!button) throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    const outcome = await this.automation.run(actor, taskId, stepsOf(button.steps), {
      projectId: button.projectId,
      via: { kind: "BUTTON", name: button.name, projectId: button.projectId },
    });
    return {
      task: await this.tasks.get(actor.id, taskId),
      results: outcome.results,
      undo: outcome.undo,
    };
  }

  /** The way back of a button pressed a moment ago (E4). */
  async undo(actor: Actor, taskId: string, undo: ButtonUndo): Promise<TaskDetails> {
    await this.automation.undo(actor, taskId, undo);
    return this.tasks.get(actor.id, taskId);
  }

  /** The inbox has no buttons; the lock makes two new buttons at once count right. */
  private async lockProject(tx: Prisma.TransactionClient, projectId: string): Promise<void> {
    const [project] = await tx.$queryRaw<{ kind: string }[]>`
      SELECT kind::text FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;
    if (project?.kind === "INBOX") {
      throw new ApiError(400, "INBOX_FIXED", "The inbox has no buttons");
    }
  }

  /** A button the user may change, by its project; a stranger finds nothing. */
  private async find(userId: string, buttonId: string) {
    const button = await this.prisma.projectButton.findUnique({ where: { id: buttonId } });
    if (!button) throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    await this.projects.requireRole(userId, button.projectId, "EDIT", NOT_FOUND);
    return button;
  }
}
