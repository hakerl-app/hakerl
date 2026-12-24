import {
  type CreateReminderRequest,
  createReminderRequestSchema,
  type ReminderInfo,
} from "@hakerl/shared";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { RemindersService } from "./reminders.service.js";

/** The current user's own reminders (A4). */
@Controller()
export class RemindersController {
  constructor(private readonly reminders: RemindersService) {}

  @Get("tasks/:id/reminders")
  list(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<ReminderInfo[]> {
    return this.reminders.list(auth.user.id, id);
  }

  @Post("tasks/:id/reminders")
  create(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: createReminderRequestSchema }) body: CreateReminderRequest,
  ): Promise<ReminderInfo> {
    return this.reminders.create(auth.user, id, body);
  }

  @Delete("reminders/:id")
  @HttpCode(204)
  remove(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<void> {
    return this.reminders.remove(auth.user.id, id);
  }
}
