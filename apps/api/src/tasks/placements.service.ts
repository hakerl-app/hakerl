import {
  type AddPlacementRequest,
  hasProjectRole,
  PLACEMENTS_MAX,
  type TaskDetails,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { lockBoards } from "../projects/board-lock.js";
import { ProjectsService } from "../projects/projects.service.js";
import { type Actor, endOfColumn, TasksService } from "./tasks.service.js";

/**
 * A task in further projects than its own (A17, spec 4.19). Its own project stays its
 * home project; in each further one the task has a column and a place on the board. Whoever
 * may edit the task and the other project puts it there; whoever may edit the task or that
 * project takes it out again.
 */
@Injectable()
export class PlacementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly live: LiveEventsService,
  ) {}

  /**
   * Puts the task into one more project: into the given column, else a done task into the
   * done column and an open one into the first other column, at the end.
   */
  async add(actor: Actor, taskId: string, input: AddPlacementRequest): Promise<TaskDetails> {
    const { projectId: homeId } = await this.tasks.requireAccess(actor.id, taskId, "EDIT");
    await this.projects.requireRole(actor.id, input.projectId, "EDIT");
    if (input.projectId === homeId) {
      throw new ApiError(409, "ALREADY_IN_PROJECT", "The task is in this project already");
    }
    await this.prisma.$transaction(async (tx) => {
      await lockBoards(tx, [input.projectId]);
      // The task itself is locked too: two requests must not both find room for one more.
      const [task] = await tx.$queryRaw<{ done: boolean; project_id: string }[]>`
        SELECT done, project_id FROM tasks WHERE id = ${taskId}::uuid FOR NO KEY UPDATE`;
      if (!task) throw new ApiError(404, "NOT_FOUND", "Task not found");
      if (task.project_id === input.projectId) {
        throw new ApiError(409, "ALREADY_IN_PROJECT", "The task is in this project already");
      }
      const target = await tx.project.findUnique({
        where: { id: input.projectId },
        select: { kind: true },
      });
      if (target?.kind === "INBOX") {
        throw new ApiError(400, "CANNOT_PLACE_HERE", "A task cannot also stand in an inbox");
      }
      const placements = await tx.taskPlacement.findMany({
        where: { taskId },
        select: { projectId: true },
      });
      if (placements.some((placement) => placement.projectId === input.projectId)) {
        throw new ApiError(409, "ALREADY_IN_PROJECT", "The task is in this project already");
      }
      if (placements.length >= PLACEMENTS_MAX) {
        throw new ApiError(
          409,
          "TOO_MANY_PROJECTS",
          `A task stands in at most ${String(PLACEMENTS_MAX)} further projects`,
        );
      }
      const columns = await tx.column.findMany({
        where: { projectId: input.projectId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        select: { id: true, isDone: true },
      });
      const column =
        input.columnId === undefined
          ? ((task.done ? columns.find((entry) => entry.isDone) : undefined) ??
            columns.find((entry) => !entry.isDone) ??
            columns[0])
          : columns.find((entry) => entry.id === input.columnId);
      if (!column) {
        throw new ApiError(400, "UNKNOWN_COLUMN", "The column does not belong to this project");
      }
      // The done column holds what is done (C11): an open task is not put there.
      if (column.isDone && !task.done) {
        throw new ApiError(400, "INVALID_INPUT", "An open task does not go into the done column");
      }
      await tx.taskPlacement.create({
        data: {
          taskId,
          projectId: input.projectId,
          columnId: column.id,
          // At the end of the column, after its own tasks and the cards placed there before;
          // an open one above what is done at the bottom.
          position: await endOfColumn(tx, column.id, !task.done),
          addedById: actor.id,
        },
      });
    });
    this.live.project(homeId, [taskId]);
    this.live.project(input.projectId, [taskId]);
    return this.tasks.get(actor.id, taskId);
  }

  /**
   * Takes the task out of a further project. Allowed to whoever may edit the task, and to
   * whoever may edit that project: over there it is their board.
   */
  async remove(userId: string, taskId: string, projectId: string): Promise<void> {
    const { projectId: homeId, role } = await this.tasks.requireAccess(userId, taskId, "READ");
    const allowed =
      hasProjectRole(role, "EDIT") ||
      hasProjectRole(await this.projects.roleOf(userId, projectId), "EDIT");
    if (!allowed) {
      throw new ApiError(403, "FORBIDDEN", "Your role in this project does not allow that");
    }
    const count = await this.prisma.$transaction(async (tx) => {
      const gone = await tx.taskPlacement.deleteMany({ where: { taskId, projectId } });
      // The values of the fields of that project go with it (A15).
      if (gone.count > 0) {
        await tx.taskFieldValue.deleteMany({ where: { taskId, field: { projectId } } });
      }
      return gone.count;
    });
    if (count === 0) throw new ApiError(404, "NOT_FOUND", "The task is not in this project");
    this.live.project(homeId, [taskId]);
    this.live.project(projectId, [taskId]);
  }
}
