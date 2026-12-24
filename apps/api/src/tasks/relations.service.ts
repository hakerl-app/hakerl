import {
  type CreateRelationRequest,
  type RelationKind,
  RELATIONS_MAX,
  type TaskRelationInfo,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma, TaskRelationType } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { HistoryService, type NewEvent } from "./history.service.js";
import { TasksService } from "./tasks.service.js";

const NOT_FOUND = "Relation not found";

/** How a kind as one task sees it is stored: the type, and whether this task comes first. */
const STORED: Record<RelationKind, { type: TaskRelationType; first: boolean }> = {
  WAITS_FOR: { type: "BLOCKS", first: false },
  BLOCKS: { type: "BLOCKS", first: true },
  RELATES: { type: "RELATES", first: true },
  DUPLICATE_OF: { type: "DUPLICATES", first: true },
  DUPLICATED_BY: { type: "DUPLICATES", first: false },
};

/** The kind of a stored relation as the task `taskId` sees it. */
function kindFor(relation: { type: TaskRelationType; fromTaskId: string }, taskId: string) {
  const first = relation.fromTaskId === taskId;
  switch (relation.type) {
    case "BLOCKS":
      return first ? "BLOCKS" : "WAITS_FOR";
    case "RELATES":
      return "RELATES";
    case "DUPLICATES":
      return first ? "DUPLICATE_OF" : "DUPLICATED_BY";
  }
}

const otherTask = {
  select: {
    id: true,
    title: true,
    projectId: true,
    done: true,
    dueDate: true,
    dueAt: true,
    deletedAt: true,
    project: { select: { name: true } },
  },
} satisfies Prisma.TaskDefaultArgs;

/**
 * Dependencies of tasks (A14, spec 4.11). A relation is stored once, with a direction;
 * each of its two tasks reads it from its own side. Somebody sees a relation only when they
 * see both tasks; a task in the trash hides its relations until it comes back. Predecessors
 * never form a circle, also not over tasks the user does not see: the check runs over all of
 * them under a lock of PostgreSQL and says nothing about what it found.
 */
@Injectable()
export class RelationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tasks: TasksService,
    private readonly projects: ProjectsService,
    private readonly live: LiveEventsService,
    private readonly history: HistoryService,
  ) {}

  /** The entries of a relation in the history of both its tasks (A12). */
  private relationEvents(
    kind: "RELATION_ADDED" | "RELATION_REMOVED",
    relation: { type: TaskRelationType; fromTaskId: string; toTaskId: string },
    projects: { from: string; to: string },
    userId: string,
  ): NewEvent[] {
    const side = (taskId: string, otherId: string, projectId: string): NewEvent => ({
      taskId,
      projectId,
      actorId: userId,
      kind,
      [kind === "RELATION_ADDED" ? "after" : "before"]: {
        kind: kindFor(relation, taskId),
        taskId: otherId,
      },
    });
    return [
      side(relation.fromTaskId, relation.toTaskId, projects.from),
      side(relation.toTaskId, relation.fromTaskId, projects.to),
    ];
  }

  /** The relations of a task that the user may see, the open ones first. */
  async list(userId: string, taskId: string): Promise<TaskRelationInfo[]> {
    await this.tasks.requireAccess(userId, taskId, "READ");
    const rows = await this.prisma.taskRelation.findMany({
      where: { OR: [{ fromTaskId: taskId }, { toTaskId: taskId }] },
      include: { fromTask: otherTask, toTask: otherTask },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const seen = await this.visibleProjects(
      userId,
      rows.map((row) => (row.fromTaskId === taskId ? row.toTask : row.fromTask).projectId),
    );
    return rows.flatMap((row) => {
      const other = row.fromTaskId === taskId ? row.toTask : row.fromTask;
      if (other.deletedAt !== null || !seen.has(other.projectId)) return [];
      return [
        {
          id: row.id,
          kind: kindFor(row, taskId),
          task: {
            id: other.id,
            title: other.title,
            projectId: other.projectId,
            projectName: other.project.name,
            done: other.done,
            dueDate: other.dueDate?.toISOString().slice(0, 10) ?? null,
            dueAt: other.dueAt?.toISOString() ?? null,
          },
        },
      ];
    });
  }

  /**
   * Relates a task to another one. Needs "Bearbeiten" for this task and reading the other
   * one; both must be open for changes (not in the archive). At most one relation between
   * two tasks, and no circle of predecessors.
   */
  async create(
    userId: string,
    taskId: string,
    input: CreateRelationRequest,
  ): Promise<TaskRelationInfo[]> {
    if (input.taskId === taskId) {
      throw new ApiError(400, "RELATION_INVALID", "A task cannot relate to itself");
    }
    const here = await this.tasks.requireAccess(userId, taskId, "EDIT");
    const there = await this.tasks.requireAccess(userId, input.taskId, "READ");
    // Neither a task in the archive (A13) nor one put aside with its archived project (C5):
    // what lies in an archive stays as it is. A task in an active further project the user
    // sees is not put aside (A17), and its own project, which they may not see, decides
    // nothing.
    const active = await this.prisma.task.count({
      where: {
        id: { in: [taskId, input.taskId] },
        archivedAt: null,
        ...this.projects.taskActiveWhere(userId),
      },
    });
    if (active < 2) {
      throw new ApiError(400, "RELATION_INVALID", "A task in the archive takes no relations");
    }
    const { type, first } = STORED[input.kind];
    const fromTaskId = first ? taskId : input.taskId;
    const toTaskId = first ? input.taskId : taskId;
    const otherProject = there.projectId;
    const projectOf = (id: string) => (id === taskId ? here.projectId : otherProject);
    await this.prisma.$transaction(async (tx) => {
      // One change of the relations at a time: two at once could close a circle.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hakerl:task-relations'))`;
      const pair = [taskId, input.taskId];
      const existing = await tx.taskRelation.count({
        where: { fromTaskId: { in: pair }, toTaskId: { in: pair } },
      });
      if (existing > 0) {
        throw new ApiError(409, "RELATION_EXISTS", "These two tasks are related already");
      }
      // The limit holds for both tasks. It counts every relation, also those to tasks the
      // user does not see, and says nothing about them, like the circle below.
      for (const id of pair) {
        const count = await tx.taskRelation.count({
          where: { OR: [{ fromTaskId: id }, { toTaskId: id }] },
        });
        if (count >= RELATIONS_MAX) {
          throw new ApiError(400, "TOO_MANY_RELATIONS", `At most ${RELATIONS_MAX} relations`);
        }
      }
      if (type === "BLOCKS" && (await reaches(tx, toTaskId, fromTaskId))) {
        // Said without names: the circle may run over tasks the user does not see.
        throw new ApiError(400, "DEPENDENCY_CYCLE", "The predecessors would form a circle");
      }
      // Under the lock: a task that was deleted for good meanwhile is gone.
      const there = await tx.task.count({
        where: { id: { in: pair }, deletedAt: null },
      });
      if (there < 2) throw new ApiError(404, "NOT_FOUND", "Task not found");
      await tx.taskRelation.create({
        data: { fromTaskId, toTaskId, type, creatorId: userId },
      });

      await this.history.record(
        tx,
        this.relationEvents(
          "RELATION_ADDED",
          { type, fromTaskId, toTaskId },
          { from: projectOf(fromTaskId), to: projectOf(toTaskId) },
          userId,
        ),
      );
    });
    this.live.project(here.projectId, [taskId]);
    this.live.project(there.projectId, [input.taskId]);
    return this.list(userId, taskId);
  }

  /** Takes a relation of this task away. Needs "Bearbeiten" for this task. */
  async remove(userId: string, taskId: string, relationId: string): Promise<TaskRelationInfo[]> {
    const here = await this.tasks.requireAccess(userId, taskId, "EDIT");
    const relation = await this.prisma.taskRelation.findFirst({
      where: { id: relationId, OR: [{ fromTaskId: taskId }, { toTaskId: taskId }] },
      include: { fromTask: otherTask, toTask: otherTask },
    });
    if (!relation) throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    const other = relation.fromTaskId === taskId ? relation.toTask : relation.fromTask;
    // A relation to a task the user does not see does not exist for them.
    const seen = await this.visibleProjects(userId, [other.projectId]);
    if (other.deletedAt !== null || !seen.has(other.projectId)) {
      throw new ApiError(404, "NOT_FOUND", NOT_FOUND);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hakerl:task-relations'))`;
      const { count } = await tx.taskRelation.deleteMany({ where: { id: relation.id } });
      if (count === 0) return;
      await this.history.record(
        tx,
        this.relationEvents(
          "RELATION_REMOVED",
          relation,
          { from: relation.fromTask.projectId, to: relation.toTask.projectId },
          userId,
        ),
      );
    });
    this.live.project(here.projectId, [taskId]);
    this.live.project(other.projectId, [other.id]);
    return this.list(userId, taskId);
  }

  /** The projects among these the user has a role in. */
  private async visibleProjects(userId: string, projectIds: readonly string[]) {
    const wanted = [...new Set(projectIds)];
    if (wanted.length === 0) return new Set<string>();
    const projects = await this.prisma.project.findMany({
      where: { id: { in: wanted }, ...this.projects.accessibleWhere(userId) },
      select: { id: true },
    });
    return new Set(projects.map((project) => project.id));
  }
}

/** Whether `goal` is a successor of `start`, over any number of steps, in any project. */
async function reaches(
  tx: Prisma.TransactionClient,
  start: string,
  goal: string,
): Promise<boolean> {
  const found = await tx.$queryRaw<{ found: boolean }[]>`
    WITH RECURSIVE after (id) AS (
      SELECT to_task_id FROM task_relations WHERE type = 'BLOCKS' AND from_task_id = ${start}::uuid
      UNION
      SELECT r.to_task_id FROM task_relations r JOIN after a ON r.from_task_id = a.id
      WHERE r.type = 'BLOCKS'
    )
    SELECT EXISTS (SELECT 1 FROM after WHERE id = ${goal}::uuid) AS found`;
  return found[0]?.found === true;
}
