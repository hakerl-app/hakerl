import {
  type CreateFieldRequest,
  createFieldRequestSchema,
  type FieldOrderRequest,
  fieldOrderRequestSchema,
  type ProjectFieldInfo,
  type UpdateFieldRequest,
  updateFieldRequestSchema,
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
import { FieldsService } from "./fields.service.js";

/** Own fields of a project (A15). The values of a task change with PATCH /api/tasks/:id. */
@Controller()
export class FieldsController {
  constructor(private readonly fields: FieldsService) {}

  @Get("projects/:id/fields")
  list(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<ProjectFieldInfo[]> {
    return this.fields.list(auth.user.id, id);
  }

  @Post("projects/:id/fields")
  create(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: createFieldRequestSchema }) body: CreateFieldRequest,
  ): Promise<ProjectFieldInfo[]> {
    return this.fields.create(auth.user.id, id, body);
  }

  @Put("projects/:id/fields/order")
  order(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: fieldOrderRequestSchema }) body: FieldOrderRequest,
  ): Promise<ProjectFieldInfo[]> {
    return this.fields.order(auth.user.id, id, body.ids);
  }

  @Patch("fields/:id")
  update(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateFieldRequestSchema }) body: UpdateFieldRequest,
  ): Promise<ProjectFieldInfo[]> {
    return this.fields.update(auth.user.id, id, body);
  }

  @Delete("fields/:id")
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<void> {
    await this.fields.remove(auth.user.id, id);
  }
}
