import {
  type CreateTeamRequest,
  createTeamRequestSchema,
  type TeamInfo,
  type UpdateTeamRequest,
  updateTeamRequestSchema,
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
  Req,
} from "@nestjs/common";
import type { Request } from "express";

import { Auth, type AuthContext, Roles } from "../auth/auth.decorators.js";
import { clientOf } from "../common/client-info.js";
import { TeamsService } from "./teams.service.js";

@Controller("teams")
export class TeamsController {
  constructor(private readonly teams: TeamsService) {}

  /** Every signed-in user sees the teams: they are needed to share a project with a team. */
  @Get()
  list(): Promise<TeamInfo[]> {
    return this.teams.list();
  }

  @Roles("ADMIN")
  @Post()
  create(
    @Auth() auth: AuthContext,
    @Body({ schema: createTeamRequestSchema }) body: CreateTeamRequest,
    @Req() request: Request,
  ): Promise<TeamInfo> {
    return this.teams.create(body, { actorId: auth.user.id, client: clientOf(request) });
  }

  @Roles("ADMIN")
  @Patch(":id")
  update(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateTeamRequestSchema }) body: UpdateTeamRequest,
    @Req() request: Request,
  ): Promise<TeamInfo> {
    return this.teams.update(id, body, { actorId: auth.user.id, client: clientOf(request) });
  }

  @Roles("ADMIN")
  @Delete(":id")
  @HttpCode(204)
  async remove(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
  ): Promise<void> {
    await this.teams.remove(id, { actorId: auth.user.id, client: clientOf(request) });
  }
}
