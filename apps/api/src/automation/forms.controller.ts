import {
  type FormRequest,
  type FormRequestDone,
  formRequestSchema,
  type FormView,
  type ProjectFormInfo,
  type SaveFormRequest,
  saveFormRequestSchema,
} from "@hakerl/shared";
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from "@nestjs/common";

import { Auth, type AuthContext, SessionOnly } from "../auth/auth.decorators.js";
import { FormsService } from "./forms.service.js";

/** The form of a project (E5): set up in the project, filled in through its own address. */
@Controller()
export class FormsController {
  constructor(private readonly forms: FormsService) {}

  @Get("projects/:id/form")
  get(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<ProjectFormInfo> {
    return this.forms.get(auth.user.id, id);
  }

  @Put("projects/:id/form")
  save(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: saveFormRequestSchema }) body: SaveFormRequest,
  ): Promise<ProjectFormInfo> {
    return this.forms.save(auth.user.id, id, body);
  }

  @Post("projects/:id/form/new-address")
  @HttpCode(200)
  newAddress(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<ProjectFormInfo> {
    return this.forms.newAddress(auth.user.id, id);
  }

  /** Only with a session: the form is for people, not for scripts with an access token. */
  @Get("forms/:token")
  @SessionOnly()
  view(@Param("token") token: string): Promise<FormView> {
    return this.forms.view(token);
  }

  @Post("forms/:token")
  @SessionOnly()
  submit(
    @Auth() auth: AuthContext,
    @Param("token") token: string,
    @Body({ schema: formRequestSchema }) body: FormRequest,
  ): Promise<FormRequestDone> {
    return this.forms.submit(auth.user, token, body);
  }
}
