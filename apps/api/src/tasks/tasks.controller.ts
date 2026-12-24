import {
  type ArchiveDoneResult,
  type BoardInfo,
  type BulkRequest,
  bulkRequestSchema,
  type BulkResult,
  type CreateSubtaskRequest,
  createSubtaskRequestSchema,
  type CreateTaskRequest,
  createTaskRequestSchema,
  type ShareTaskRequest,
  shareTaskRequestSchema,
  type TaskDetails,
  type TaskHistoryPage,
  type TaskSummary,
  type UndoDoneRequest,
  undoDoneRequestSchema,
  type UpdateSubtaskRequest,
  updateSubtaskRequestSchema,
  type UpdateTaskRequest,
  updateTaskRequestSchema,
  type WatchInfo,
  type UserSummary,
} from "@hakerl/shared";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { BulkService } from "./bulk.service.js";
import { HistoryService } from "./history.service.js";
import { TasksService } from "./tasks.service.js";

/** Tasks (A1). Access follows the task's project; see TasksService. */
@Controller()
export class TasksController {
  constructor(
    private readonly tasks: TasksService,
    private readonly bulk: BulkService,
    private readonly history: HistoryService,
  ) {}

  /** The history of a task (A12), newest first; `before` is the `next` of the last page. */
  @Get("tasks/:id/history")
  historyOf(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("before") before?: string,
  ): Promise<TaskHistoryPage> {
    return this.history.list(auth.user.id, id, before);
  }

  /**
   * One change for many tasks (G4), all or nothing; or, with `restore`, the way back to the
   * states an earlier change answered with.
   */
  @Post("tasks/bulk")
  @HttpCode(200)
  changeMany(
    @Auth() auth: AuthContext,
    @Body({ schema: bulkRequestSchema }) body: BulkRequest,
  ): Promise<BulkResult> {
    return "restore" in body
      ? this.bulk.restore(auth.user, body.restore)
      : this.bulk.change(auth.user, body.taskIds, body.change);
  }

  @Get("projects/:projectId/board")
  board(
    @Auth() auth: AuthContext,
    @Param("projectId", ParseUUIDPipe) projectId: string,
  ): Promise<BoardInfo> {
    return this.tasks.board(auth.user.id, projectId);
  }

  /** The archive of a project (A13). */
  @Get("projects/:projectId/archive")
  archive(
    @Auth() auth: AuthContext,
    @Param("projectId", ParseUUIDPipe) projectId: string,
  ): Promise<TaskSummary[]> {
    return this.tasks.archive(auth.user.id, projectId);
  }

  /** Puts all done tasks of a project into the archive. */
  @Post("projects/:projectId/archive-done")
  @HttpCode(200)
  archiveDone(
    @Auth() auth: AuthContext,
    @Param("projectId", ParseUUIDPipe) projectId: string,
  ): Promise<ArchiveDoneResult> {
    return this.tasks.archiveDone(auth.user.id, projectId);
  }

  @Post("projects/:projectId/tasks")
  create(
    @Auth() auth: AuthContext,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body({ schema: createTaskRequestSchema }) body: CreateTaskRequest,
  ): Promise<TaskDetails> {
    return this.tasks.create(auth.user, projectId, body);
  }

  /**
   * Quick capture from a phone (H3): one task in the caller's own inbox, from what was shared.
   * Also for an access token that may write, as a shortcut on an iPhone sends it.
   */
  @Post("inbox/tasks")
  createFromShare(
    @Auth() auth: AuthContext,
    @Body({ schema: shareTaskRequestSchema }) body: ShareTaskRequest,
  ): Promise<TaskDetails> {
    return this.tasks.createFromShare(auth.user, body);
  }

  /** Watching a task (D7): told of comments, done and opened again, without being responsible. */
  @Put("tasks/:id/watch")
  watch(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<WatchInfo> {
    return this.tasks.watch(auth.user.id, id, true);
  }

  @Delete("tasks/:id/watch")
  unwatch(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<WatchInfo> {
    return this.tasks.watch(auth.user.id, id, false);
  }

  @Get("tasks/:id")
  get(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<TaskDetails> {
    return this.tasks.get(auth.user.id, id);
  }

  /** Who can be assigned or mentioned: people with access to any project of the task (A17). */
  @Get("tasks/:id/people")
  people(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<UserSummary[]> {
    return this.tasks.people(auth.user.id, id);
  }

  @Patch("tasks/:id")
  update(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateTaskRequestSchema }) body: UpdateTaskRequest,
  ): Promise<TaskDetails> {
    return this.tasks.update(auth.user, id, body);
  }

  /** Takes a check-off of a moment ago back, with the place on the board (V52, G5). */
  @Post("tasks/:id/undo-done")
  @HttpCode(200)
  undoDone(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: undoDoneRequestSchema }) body: UndoDoneRequest,
  ): Promise<TaskDetails> {
    return this.tasks.undoDone(auth.user, id, body);
  }

  /** Adds an item to the task's checklist (A8). */
  @Post("tasks/:id/subtasks")
  addSubtask(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: createSubtaskRequestSchema }) body: CreateSubtaskRequest,
  ): Promise<TaskDetails> {
    return this.tasks.addSubtask(auth.user.id, id, body);
  }

  @Patch("subtasks/:id")
  updateSubtask(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateSubtaskRequestSchema }) body: UpdateSubtaskRequest,
  ): Promise<TaskDetails> {
    return this.tasks.updateSubtask(auth.user.id, id, body);
  }

  @Delete("subtasks/:id")
  removeSubtask(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<TaskDetails> {
    return this.tasks.removeSubtask(auth.user.id, id);
  }

  /** Moves the task to the trash. */
  @Delete("tasks/:id")
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<void> {
    await this.tasks.remove(auth.user.id, id);
  }
}
