import {
  applyProjectTemplateRequestSchema,
  type ApplyTaskTemplateRequest,
  applyTaskTemplateRequestSchema,
  createProjectTemplateRequestSchema,
  createTaskTemplateRequestSchema,
  type ProjectDetails,
  type ProjectTemplateInfo,
  type TaskDetails,
  type TaskTemplateInfo,
  type UpdateTemplateRequest,
  updateTemplateRequestSchema,
} from "@hakerl/shared";
import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import {
  type ApplyProjectTemplate,
  type CreateProjectTemplate,
  type CreateTaskTemplate,
  TemplatesService,
} from "./templates.service.js";

/**
 * Task templates (E1) and project templates (E2). The lists hold what the user sees: their
 * own templates and those shared with the team. Every change answers with that whole list.
 */
@Controller()
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get("task-templates")
  taskTemplates(@Auth() auth: AuthContext): Promise<TaskTemplateInfo[]> {
    return this.templates.listTaskTemplates(auth.user.id);
  }

  @Post("task-templates")
  createTaskTemplate(
    @Auth() auth: AuthContext,
    @Body({ schema: createTaskTemplateRequestSchema }) body: CreateTaskTemplate,
  ): Promise<TaskTemplateInfo[]> {
    return this.templates.createTaskTemplate(auth.user, body);
  }

  @Patch("task-templates/:id")
  async updateTaskTemplate(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateTemplateRequestSchema }) body: UpdateTemplateRequest,
  ): Promise<TaskTemplateInfo[]> {
    await this.templates.update("task", auth.user.id, id, body);
    return this.templates.listTaskTemplates(auth.user.id);
  }

  @Delete("task-templates/:id")
  async removeTaskTemplate(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<TaskTemplateInfo[]> {
    await this.templates.remove("task", auth.user.id, id);
    return this.templates.listTaskTemplates(auth.user.id);
  }

  /** A new task from the template, in a project where the user may change tasks. */
  @Post("task-templates/:id/apply")
  applyTaskTemplate(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: applyTaskTemplateRequestSchema }) body: ApplyTaskTemplateRequest,
  ): Promise<TaskDetails> {
    return this.templates.applyTaskTemplate(auth.user, id, body);
  }

  @Get("project-templates")
  projectTemplates(@Auth() auth: AuthContext): Promise<ProjectTemplateInfo[]> {
    return this.templates.listProjectTemplates(auth.user.id);
  }

  @Post("project-templates")
  createProjectTemplate(
    @Auth() auth: AuthContext,
    @Body({ schema: createProjectTemplateRequestSchema }) body: CreateProjectTemplate,
  ): Promise<ProjectTemplateInfo[]> {
    return this.templates.createProjectTemplate(auth.user, body);
  }

  @Patch("project-templates/:id")
  async updateProjectTemplate(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateTemplateRequestSchema }) body: UpdateTemplateRequest,
  ): Promise<ProjectTemplateInfo[]> {
    await this.templates.update("project", auth.user.id, id, body);
    return this.templates.listProjectTemplates(auth.user.id);
  }

  @Delete("project-templates/:id")
  async removeProjectTemplate(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<ProjectTemplateInfo[]> {
    await this.templates.remove("project", auth.user.id, id);
    return this.templates.listProjectTemplates(auth.user.id);
  }

  /** A new project or list from the template, owned by the user. */
  @Post("project-templates/:id/apply")
  applyProjectTemplate(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: applyProjectTemplateRequestSchema }) body: ApplyProjectTemplate,
  ): Promise<ProjectDetails> {
    return this.templates.applyProjectTemplate(auth.user, id, body);
  }
}
