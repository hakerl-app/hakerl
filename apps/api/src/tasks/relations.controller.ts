import {
  type CreateRelationRequest,
  createRelationRequestSchema,
  type TaskRelationInfo,
} from "@hakerl/shared";
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post } from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { RelationsService } from "./relations.service.js";

/** Dependencies of a task (A14). Each answer is the list of relations the user sees now. */
@Controller("tasks/:id/relations")
export class RelationsController {
  constructor(private readonly relations: RelationsService) {}

  @Get()
  list(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) taskId: string,
  ): Promise<TaskRelationInfo[]> {
    return this.relations.list(auth.user.id, taskId);
  }

  @Post()
  create(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) taskId: string,
    @Body({ schema: createRelationRequestSchema }) body: CreateRelationRequest,
  ): Promise<TaskRelationInfo[]> {
    return this.relations.create(auth.user.id, taskId, body);
  }

  @Delete(":relationId")
  remove(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) taskId: string,
    @Param("relationId", ParseUUIDPipe) relationId: string,
  ): Promise<TaskRelationInfo[]> {
    return this.relations.remove(auth.user.id, taskId, relationId);
  }
}
