import {
  type CreateTimeEntryRequest,
  createTimeEntryRequestSchema,
  type TimeEntryInfo,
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
import { TimeService } from "./time.service.js";

/** Time spent on a task (A16). The estimate itself changes with PATCH /api/tasks/:id. */
@Controller()
export class TimeController {
  constructor(private readonly time: TimeService) {}

  @Get("tasks/:id/time")
  list(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<TimeEntryInfo[]> {
    return this.time.list(auth.user.id, id);
  }

  @Post("tasks/:id/time")
  create(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: createTimeEntryRequestSchema }) body: CreateTimeEntryRequest,
  ): Promise<TimeEntryInfo> {
    return this.time.create(auth.user, id, body);
  }

  @Delete("time-entries/:id")
  @HttpCode(204)
  async remove(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<void> {
    await this.time.remove(auth.user.id, id);
  }
}
