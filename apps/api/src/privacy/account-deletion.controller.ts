import { type DeleteUserRequest, deleteUserRequestSchema } from "@hakerl/shared";
import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, Req } from "@nestjs/common";
import type { Request } from "express";

import { Auth, type AuthContext, Roles } from "../auth/auth.decorators.js";
import { clientOf } from "../common/client-info.js";
import { AccountDeletionService } from "./account-deletion.service.js";

/**
 * The deletion of an account for good (I6), for admins: POST /api/users/:id/delete with the
 * name of the account as a confirmation. Only a blocked account; a POST and not a DELETE,
 * because the confirmation is a body.
 */
@Roles("ADMIN")
@Controller("users")
export class AccountDeletionController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Post(":id/delete")
  @HttpCode(204)
  async delete(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: deleteUserRequestSchema }) body: DeleteUserRequest,
    @Req() request: Request,
  ): Promise<void> {
    await this.deletion.delete(auth.user.id, id, body.name, clientOf(request));
  }
}
