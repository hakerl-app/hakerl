import {
  type CreateNoteRequest,
  createNoteSchema,
  type NoteInfo,
  type NoteSummary,
  type TaskNote,
  type TrashedNote,
  type UpdateNoteRequest,
  updateNoteSchema,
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
} from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { NotesService } from "./notes.service.js";

/** Notes of projects and lists (C19). Access follows the project; see NotesService. */
@Controller()
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  @Get("projects/:id/notes")
  list(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<NoteSummary[]> {
    return this.notes.list(auth.user.id, id);
  }

  @Post("projects/:id/notes")
  create(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: createNoteSchema }) body: CreateNoteRequest,
  ): Promise<NoteInfo> {
    return this.notes.create(auth.user.id, id, body);
  }

  @Get("projects/:id/notes/trash")
  trash(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<TrashedNote[]> {
    return this.notes.trash(auth.user.id, id);
  }

  @Get("notes/:id")
  get(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<NoteInfo> {
    return this.notes.get(auth.user.id, id);
  }

  @Patch("notes/:id")
  update(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateNoteSchema }) body: UpdateNoteRequest,
  ): Promise<NoteInfo> {
    return this.notes.update(auth.user.id, id, body);
  }

  @Delete("notes/:id")
  @HttpCode(204)
  remove(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<void> {
    return this.notes.remove(auth.user.id, id);
  }

  @Post("notes/:id/restore")
  @HttpCode(200)
  restore(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<NoteInfo> {
    return this.notes.restore(auth.user.id, id);
  }

  @Put("notes/:id/tasks/:taskId")
  link(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("taskId", ParseUUIDPipe) taskId: string,
  ): Promise<NoteInfo> {
    return this.notes.link(auth.user.id, id, taskId);
  }

  @Delete("notes/:id/tasks/:taskId")
  unlink(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("taskId", ParseUUIDPipe) taskId: string,
  ): Promise<NoteInfo> {
    return this.notes.unlink(auth.user.id, id, taskId);
  }

  @Get("tasks/:id/notes")
  ofTask(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<TaskNote[]> {
    return this.notes.ofTask(auth.user.id, id);
  }
}
