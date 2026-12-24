import {
  type AdminUser,
  type CreateUserRequest,
  createUserRequestSchema,
  languageOf,
  type UpdateUserRequest,
  updateUserRequestSchema,
  type UserWithTemporaryPassword,
} from "@hakerl/shared";
import {
  Body,
  Controller,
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
import { AccessMailService } from "./access-mail.service.js";
import { generateTemporaryPassword } from "./temporary-password.js";
import { toAdminUser, UsersService } from "./users.service.js";

/** User administration (I1). Every route here is for admins only. */
@Roles("ADMIN")
@Controller("users")
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly mail: AccessMailService,
  ) {}

  @Get()
  list(): Promise<AdminUser[]> {
    return this.users.list();
  }

  /**
   * Creates an account with a temporary password. The password is returned exactly once, and
   * goes to the new user by e-mail where a mail server is set up.
   */
  @Post()
  async create(
    @Auth() auth: AuthContext,
    @Body({ schema: createUserRequestSchema }) body: CreateUserRequest,
    @Req() request: Request,
  ): Promise<UserWithTemporaryPassword> {
    const temporaryPassword = generateTemporaryPassword();
    const user = await this.users.create(
      {
        ...body,
        // Without a choice the account speaks as the admin does (J8).
        language: body.language ?? languageOf(auth.user.language),
        password: temporaryPassword,
        mustChangePassword: true,
      },
      { actorId: auth.user.id, client: clientOf(request) },
    );
    const mail = await this.mail.send({
      kind: "invitation",
      to: user.email,
      name: user.name,
      language: languageOf(user.language),
      temporaryPassword,
      by: auth.user.name,
    });
    return { user: toAdminUser(user), temporaryPassword, mail };
  }

  /** Changes name, initials, role, or blocks and unblocks the account. */
  @Patch(":id")
  update(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateUserRequestSchema }) body: UpdateUserRequest,
    @Req() request: Request,
  ): Promise<AdminUser> {
    return this.users.update(auth.user.id, id, body, clientOf(request));
  }

  /**
   * Sets a new temporary password; the user must change it at the next sign-in. It goes to
   * them by e-mail as well, where a mail server is set up.
   */
  @Post(":id/reset-password")
  @HttpCode(200)
  async resetPassword(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
  ): Promise<UserWithTemporaryPassword> {
    const temporaryPassword = generateTemporaryPassword();
    const user = await this.users.resetPassword(id, temporaryPassword, {
      actorId: auth.user.id,
      client: clientOf(request),
    });
    const mail = await this.mail.send({
      kind: "reset",
      to: user.email,
      name: user.name,
      language: await this.users.languageOf(id),
      temporaryPassword,
      by: auth.user.name,
    });
    return { user, temporaryPassword, mail };
  }
}
