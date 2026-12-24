import {
  type CreateExternalCalendarRequest,
  createExternalCalendarSchema,
  type ExternalCalendarInfo,
  type ExternalEventsInfo,
  type RenameExternalCalendarRequest,
  renameExternalCalendarSchema,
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

import { Auth, type AuthContext, SessionOnly } from "../auth/auth.decorators.js";
import { ExternalCalendarsService } from "./external-calendars.service.js";

/**
 * The own calendars of other programs (F8). Only with a session: the appointments are private
 * matters of the person, and an access token is for tasks.
 */
@SessionOnly()
@Controller("external-calendars")
export class ExternalCalendarsController {
  constructor(private readonly calendars: ExternalCalendarsService) {}

  @Get()
  list(@Auth() auth: AuthContext): Promise<ExternalCalendarInfo[]> {
    return this.calendars.list(auth.user);
  }

  /** The appointments of today. */
  @Get("today")
  today(@Auth() auth: AuthContext): Promise<ExternalEventsInfo> {
    return this.calendars.today(auth.user);
  }

  @Post()
  create(
    @Auth() auth: AuthContext,
    @Body({ schema: createExternalCalendarSchema }) body: CreateExternalCalendarRequest,
  ): Promise<ExternalCalendarInfo> {
    return this.calendars.create(auth.user, body);
  }

  @Patch(":id")
  rename(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: renameExternalCalendarSchema }) body: RenameExternalCalendarRequest,
  ): Promise<ExternalCalendarInfo> {
    return this.calendars.rename(auth.user, id, body.name);
  }

  @Delete(":id")
  @HttpCode(204)
  remove(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<void> {
    return this.calendars.remove(auth.user, id);
  }
}
