import {
  type AddPlacementRequest,
  addPlacementRequestSchema,
  type TaskDetails,
} from "@hakerl/shared";
import { Body, Controller, Delete, HttpCode, Param, ParseUUIDPipe, Post } from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { PlacementsService } from "./placements.service.js";

/** A task in further projects than its own (A17). */
@Controller("tasks/:id/projects")
export class PlacementsController {
  constructor(private readonly placements: PlacementsService) {}

  @Post()
  add(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: addPlacementRequestSchema }) body: AddPlacementRequest,
  ): Promise<TaskDetails> {
    return this.placements.add(auth.user, id, body);
  }

  @Delete(":projectId")
  @HttpCode(204)
  async remove(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("projectId", ParseUUIDPipe) projectId: string,
  ): Promise<void> {
    await this.placements.remove(auth.user.id, id, projectId);
  }
}
