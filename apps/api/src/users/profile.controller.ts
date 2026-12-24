import {
  type CurrentUser,
  type UpdateProfileRequest,
  updateProfileRequestSchema,
} from "@hakerl/shared";
import { Body, Controller, Patch } from "@nestjs/common";

import { Auth, type AuthContext, SessionOnly } from "../auth/auth.decorators.js";
import { toCurrentUser } from "../auth/auth.service.js";
import { UsersService } from "./users.service.js";

/** The user's own profile (J5): name, initials, time zone, appearance. Not with a token (F5). */
@SessionOnly()
@Controller("profile")
export class ProfileController {
  constructor(private readonly users: UsersService) {}

  @Patch()
  async update(
    @Auth() auth: AuthContext,
    @Body({ schema: updateProfileRequestSchema }) body: UpdateProfileRequest,
  ): Promise<CurrentUser> {
    return toCurrentUser(await this.users.updateProfile(auth.user.id, body));
  }
}
