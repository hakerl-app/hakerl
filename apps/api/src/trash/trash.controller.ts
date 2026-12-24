import type { TaskDetails, TrashedTask } from "@hakerl/shared";
import { Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from "@nestjs/common";
import type { Request } from "express";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { clientOf } from "../common/client-info.js";
import { TrashService } from "./trash.service.js";

/** The trash of a project (A13). See TrashService for who may do what. */
@Controller()
export class TrashController {
  constructor(private readonly trash: TrashService) {}

  @Get("projects/:projectId/trash")
  list(
    @Auth() auth: AuthContext,
    @Param("projectId", ParseUUIDPipe) projectId: string,
  ): Promise<TrashedTask[]> {
    return this.trash.list(auth.user.id, projectId);
  }

  @Post("tasks/:id/restore")
  @HttpCode(200)
  restore(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<TaskDetails> {
    return this.trash.restore(auth.user.id, id);
  }

  /** Deletes a task in the trash for good. */
  @Delete("trash/tasks/:id")
  @HttpCode(204)
  purge(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
  ): Promise<void> {
    return this.trash.purge(auth.user.id, id, new Date(), clientOf(request));
  }
}
