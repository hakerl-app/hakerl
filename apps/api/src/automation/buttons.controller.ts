import {
  type ButtonOrderRequest,
  buttonOrderRequestSchema,
  type ButtonRunResult,
  type ButtonUndo,
  buttonUndoSchema,
  type CreateButtonRequest,
  createButtonRequestSchema,
  type ProjectButtonInfo,
  type TaskDetails,
  type UpdateButtonRequest,
  updateButtonRequestSchema,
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
import { ButtonsService } from "./buttons.service.js";

/** Buttons of a project (E4): steps that run on a task with one click. */
@Controller()
export class ButtonsController {
  constructor(private readonly buttons: ButtonsService) {}

  @Get("projects/:id/buttons")
  list(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<ProjectButtonInfo[]> {
    return this.buttons.list(auth.user.id, id);
  }

  @Post("projects/:id/buttons")
  create(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: createButtonRequestSchema }) body: CreateButtonRequest,
  ): Promise<ProjectButtonInfo[]> {
    return this.buttons.create(auth.user.id, id, body);
  }

  @Put("projects/:id/buttons/order")
  order(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: buttonOrderRequestSchema }) body: ButtonOrderRequest,
  ): Promise<ProjectButtonInfo[]> {
    return this.buttons.order(auth.user.id, id, body.ids);
  }

  @Patch("buttons/:id")
  update(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateButtonRequestSchema }) body: UpdateButtonRequest,
  ): Promise<ProjectButtonInfo[]> {
    return this.buttons.update(auth.user.id, id, body);
  }

  @Delete("buttons/:id")
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<void> {
    await this.buttons.remove(auth.user.id, id);
  }

  @Post("tasks/:id/buttons/:buttonId/run")
  @HttpCode(200)
  run(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) taskId: string,
    @Param("buttonId", ParseUUIDPipe) buttonId: string,
  ): Promise<ButtonRunResult> {
    return this.buttons.run(auth.user, taskId, buttonId);
  }

  @Post("tasks/:id/buttons/undo")
  @HttpCode(200)
  undo(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) taskId: string,
    @Body({ schema: buttonUndoSchema }) body: ButtonUndo,
  ): Promise<TaskDetails> {
    return this.buttons.undo(auth.user, taskId, body);
  }
}
