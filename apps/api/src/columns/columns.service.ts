import {
  type ColumnInfo,
  COLUMNS_PER_PROJECT,
  type CreateColumnRequest,
  type ProjectRole,
  type UpdateColumnRequest,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { lockBoards } from "../projects/board-lock.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";

const inOrder = [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }] as const;

/**
 * Columns of a board (C1, spec 4.4). Their names are free, their order is stored on
 * the server and is the same for everybody who sees the project.
 *
 * Changing columns needs "Bearbeiten". A project the user has no role in behaves like one that
 * does not exist (404), and so do its columns. Lists and the inbox keep their one column.
 */
@Injectable()
export class ColumnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly live: LiveEventsService,
  ) {}

  /** Adds a column at the end of the board. */
  async create(
    userId: string,
    projectId: string,
    input: CreateColumnRequest,
  ): Promise<ColumnInfo[]> {
    await this.projects.requireRole(userId, projectId, "EDIT");
    await this.prisma.$transaction(async (tx) => {
      await this.requireBoard(tx, projectId);
      const columns = await tx.column.findMany({
        where: { projectId },
        select: { position: true },
      });
      if (columns.length >= COLUMNS_PER_PROJECT) {
        throw new ApiError(400, "TOO_MANY_COLUMNS", `At most ${COLUMNS_PER_PROJECT} columns`);
      }
      const last = Math.max(-1, ...columns.map((column) => column.position));
      await tx.column.create({ data: { projectId, name: input.name, position: last + 1 } });
    });
    this.live.project(projectId);
    return this.list(projectId);
  }

  /** Renames a column, moves it, marks it as the done column or sets its limit (C13). */
  async update(
    userId: string,
    columnId: string,
    changes: UpdateColumnRequest,
  ): Promise<ColumnInfo[]> {
    const { projectId } = await this.find(userId, columnId, "EDIT");
    await this.prisma.$transaction(async (tx) => {
      await this.requireBoard(tx, projectId);
      const columns = await tx.column.findMany({
        where: { projectId },
        orderBy: [...inOrder],
        select: { id: true, position: true, isDone: true },
      });
      const found = columns.find((entry) => entry.id === columnId);
      // Deleted by somebody else in the meantime.
      if (!found) throw new ApiError(404, "NOT_FOUND", "Column not found");
      const column = { id: found.id, position: found.position };
      // A limit (C13) counts open cards; the done column only ever fills up.
      const doneAfter = changes.done ?? found.isDone;
      if (changes.limit !== undefined && changes.limit !== null && doneAfter) {
        throw new ApiError(400, "LIMIT_ON_DONE_COLUMN", "The done column has no limit");
      }
      // Beside the done column there is always a column for open tasks: the only column of a
      // board cannot take the mark, or every new task would be born done.
      if (changes.done === true && columns.length === 1) {
        throw new ApiError(
          400,
          "LAST_OPEN_COLUMN",
          "The only column of a board cannot be the done column",
        );
      }
      if (changes.name !== undefined) {
        await tx.column.update({ where: { id: columnId }, data: { name: changes.name } });
      }
      // The done column (C11): one per project, so the mark moves. The tasks stay as they are.
      if (changes.done === true) {
        await tx.column.updateMany({
          where: { projectId, isDone: true, id: { not: columnId } },
          data: { isDone: false },
        });
      }
      if (changes.done !== undefined) {
        await tx.column.update({
          where: { id: columnId },
          // Made the done column, it loses its limit (C13).
          data: { isDone: changes.done, ...(changes.done ? { wipLimit: null } : {}) },
        });
      }
      if (changes.limit !== undefined) {
        await tx.column.update({ where: { id: columnId }, data: { wipLimit: changes.limit } });
      }
      if (changes.position === undefined) return;
      const others = columns.filter((entry) => entry.id !== columnId);
      await this.renumber(tx, [
        ...others.slice(0, changes.position),
        column,
        ...others.slice(changes.position),
      ]);
    });
    this.live.project(projectId);
    return this.list(projectId);
  }

  /**
   * Removes a column. Its tasks, also those in the archive and in the trash, move to the end of
   * the column `moveTo`, in their order, and after them the cards of other projects placed in
   * the column (A17); without either no target is needed. The last column
   * stays: a board without columns could hold no tasks.
   */
  async remove(userId: string, columnId: string, moveTo: string | null): Promise<ColumnInfo[]> {
    const { projectId } = await this.find(userId, columnId, "EDIT");
    await this.prisma.$transaction(
      async (tx) => {
        await this.requireBoard(tx, projectId);
        const columns = await tx.column.findMany({
          where: { projectId },
          orderBy: [...inOrder],
          select: { id: true, position: true, isDone: true },
        });
        const column = columns.find((entry) => entry.id === columnId);
        if (!column) throw new ApiError(404, "NOT_FOUND", "Column not found");
        if (columns.length === 1) {
          throw new ApiError(400, "LAST_COLUMN", "The last column of a board cannot be deleted");
        }
        // Beside the done column there is always a column for open tasks (C11).
        if (
          !column.isDone &&
          columns.some((entry) => entry.isDone) &&
          columns.filter((entry) => !entry.isDone).length === 1
        ) {
          throw new ApiError(
            400,
            "LAST_OPEN_COLUMN",
            "The last column beside the done column cannot be deleted",
          );
        }
        const tasks = await tx.task.count({ where: { columnId } });
        // Cards of other projects placed here (A17) go along, after the tasks of the column.
        const placed = await tx.taskPlacement.count({ where: { columnId } });
        if (tasks + placed > 0) {
          if (moveTo === null) {
            throw new ApiError(409, "COLUMN_NOT_EMPTY", "Say where the tasks of the column go");
          }
          if (moveTo === columnId || !columns.some((entry) => entry.id === moveTo)) {
            throw new ApiError(
              400,
              "INVALID_INPUT",
              "moveTo must be another column of the project",
            );
          }
          const [last, lastPlaced] = await Promise.all([
            tx.task.aggregate({ where: { columnId: moveTo }, _max: { position: true } }),
            tx.taskPlacement.aggregate({ where: { columnId: moveTo }, _max: { position: true } }),
          ]);
          const start = Math.max(last._max.position ?? -1, lastPlaced._max.position ?? -1) + 1;
          // One statement however many tasks there are: a column that was used for years holds
          // thousands of them in the archive.
          await tx.$executeRaw`
          UPDATE tasks AS t
          SET column_id = ${moveTo}::uuid, position = ${start}::int + moved.place, updated_at = now()
          FROM (
            SELECT id, (row_number() OVER (ORDER BY position, id) - 1)::int AS place
            FROM tasks WHERE column_id = ${columnId}::uuid
          ) AS moved
          WHERE t.id = moved.id`;
          await tx.$executeRaw`
          UPDATE task_placements AS p
          SET column_id = ${moveTo}::uuid, position = ${start + tasks}::int + moved.place
          FROM (
            SELECT task_id, (row_number() OVER (ORDER BY position, task_id) - 1)::int AS place
            FROM task_placements WHERE column_id = ${columnId}::uuid
          ) AS moved
          WHERE p.task_id = moved.task_id AND p.column_id = ${columnId}::uuid`;
          // What is done stays below what is open there (spec 4.4).
          if (!columns.some((entry) => entry.id === moveTo && entry.isDone)) {
            await this.doneToBottom(tx, moveTo);
          }
        }
        await tx.column.delete({ where: { id: columnId } });
        await this.renumber(
          tx,
          columns.filter((entry) => entry.id !== columnId),
        );
        // A column used for years holds thousands of tasks; on a busy server moving them takes
        // longer than the usual five seconds of a transaction, which would then fail as a whole.
      },
      { maxWait: 10_000, timeout: 60_000 },
    );
    // Without the ids of the moved tasks: there can be thousands.
    this.live.project(projectId);
    return this.list(projectId);
  }

  /** Puts the done cards of a column below the open ones, in their order. */
  private async doneToBottom(tx: Prisma.TransactionClient, columnId: string): Promise<void> {
    const bottom = Prisma.sql`
      SELECT coalesce(max(position), -1) AS position FROM (
        SELECT position FROM tasks WHERE column_id = ${columnId}::uuid
        UNION ALL SELECT position FROM task_placements WHERE column_id = ${columnId}::uuid
      ) AS cards`;
    await tx.$executeRaw`
      UPDATE tasks AS t SET position = bottom.position + sunk.place
      FROM (${bottom}) AS bottom, (
        SELECT id, (row_number() OVER (ORDER BY position, id))::int AS place
        FROM tasks WHERE column_id = ${columnId}::uuid AND done
      ) AS sunk
      WHERE t.id = sunk.id`;
    await tx.$executeRaw`
      UPDATE task_placements AS p SET position = bottom.position + sunk.place
      FROM (${bottom}) AS bottom, (
        SELECT c.task_id, (row_number() OVER (ORDER BY c.position, c.task_id))::int AS place
        FROM task_placements c JOIN tasks t ON t.id = c.task_id
        WHERE c.column_id = ${columnId}::uuid AND t.done
      ) AS sunk
      WHERE p.task_id = sunk.task_id AND p.column_id = ${columnId}::uuid`;
  }

  /** The columns of a project in their order. */
  private async list(projectId: string): Promise<ColumnInfo[]> {
    const columns = await this.prisma.column.findMany({
      where: { projectId },
      orderBy: [...inOrder],
      select: { id: true, name: true, position: true, isDone: true, wipLimit: true },
    });
    return columns.map(({ isDone, wipLimit, ...column }) => ({
      ...column,
      done: isDone,
      limit: wipLimit,
    }));
  }

  /** Gives the columns the positions 0, 1, 2 … in the given order. */
  private async renumber(
    tx: Prisma.TransactionClient,
    columns: readonly { id: string; position: number }[],
  ): Promise<void> {
    for (const [position, column] of columns.entries()) {
      if (column.position === position) continue;
      await tx.column.update({ where: { id: column.id }, data: { position } });
    }
  }

  /** Only a project with a board has columns to change; a list and the inbox have one. */
  private async requireBoard(tx: Prisma.TransactionClient, projectId: string): Promise<void> {
    // Changes to the columns of one project wait for each other, and for moves of its cards.
    await lockBoards(tx, [projectId]);
    const [project] = await tx.$queryRaw<{ kind: string }[]>`
      SELECT kind::text FROM projects WHERE id = ${projectId}::uuid`;
    if (project?.kind !== "PROJECT") {
      throw new ApiError(400, "NOT_A_BOARD", "Lists and the inbox have no columns to change");
    }
  }

  /** A column and its project, for a user with at least the given role. */
  private async find(
    userId: string,
    columnId: string,
    minimum: ProjectRole,
  ): Promise<{ projectId: string }> {
    const column = await this.prisma.column.findUnique({
      where: { id: columnId },
      select: { projectId: true },
    });
    // No access looks exactly like "does not exist".
    if (!column) throw new ApiError(404, "NOT_FOUND", "Column not found");
    await this.projects.requireRole(userId, column.projectId, minimum, "Column not found");
    return column;
  }
}
