import {
  type CreateRuleRequest,
  createRuleRequestSchema,
  type ProjectRuleInfo,
  type UpdateRuleRequest,
  updateRuleRequestSchema,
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
} from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { RulesService } from "./rules.service.js";

/** Rules of a project (E3): "Wenn … dann …". */
@Controller()
export class RulesController {
  constructor(private readonly rules: RulesService) {}

  @Get("projects/:id/rules")
  list(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<ProjectRuleInfo[]> {
    return this.rules.list(auth.user.id, id);
  }

  @Post("projects/:id/rules")
  create(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: createRuleRequestSchema }) body: CreateRuleRequest,
  ): Promise<ProjectRuleInfo[]> {
    return this.rules.create(auth.user, id, body);
  }

  @Patch("rules/:id")
  update(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateRuleRequestSchema }) body: UpdateRuleRequest,
  ): Promise<ProjectRuleInfo[]> {
    return this.rules.update(auth.user, id, body);
  }

  @Delete("rules/:id")
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<void> {
    await this.rules.remove(auth.user.id, id);
  }
}
