import {
  type ColumnInfo,
  type CreateColumnRequest,
  createColumnRequestSchema,
  type UpdateColumnRequest,
  updateColumnRequestSchema,
} from "@hakerl/shared";
import { Body, Controller, Delete, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { ColumnsService } from "./columns.service.js";

/** Columns of a board (C1). Every answer is the whole list of columns in their order. */
@Controller()
export class ColumnsController {
  constructor(private readonly columns: ColumnsService) {}

  @Post("projects/:projectId/columns")
  create(
    @Auth() auth: AuthContext,
    @Param("projectId", ParseUUIDPipe) projectId: string,
    @Body({ schema: createColumnRequestSchema }) body: CreateColumnRequest,
  ): Promise<ColumnInfo[]> {
    return this.columns.create(auth.user.id, projectId, body);
  }

  @Patch("columns/:id")
  update(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateColumnRequestSchema }) body: UpdateColumnRequest,
  ): Promise<ColumnInfo[]> {
    return this.columns.update(auth.user.id, id, body);
  }

  /** DELETE /api/columns/:id?moveTo=<column> — moveTo names where the tasks go. */
  @Delete("columns/:id")
  remove(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("moveTo", new ParseUUIDPipe({ optional: true })) moveTo?: string,
  ): Promise<ColumnInfo[]> {
    return this.columns.remove(auth.user.id, id, moveTo ?? null);
  }
}
