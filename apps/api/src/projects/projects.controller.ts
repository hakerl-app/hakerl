import {
  type CopyProjectRequest,
  copyProjectRequestSchema,
  type CreateProjectRequest,
  createProjectRequestSchema,
  type OwnerlessProject,
  type ProjectDetails,
  type ProjectInfo,
  type SetProjectSharesRequest,
  setProjectSharesRequestSchema,
  type TransferOwnershipRequest,
  transferOwnershipRequestSchema,
  type UpdateProjectRequest,
  updateProjectRequestSchema,
  type UserSummary,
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
  Put,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";

import { Auth, type AuthContext, Roles } from "../auth/auth.decorators.js";
import { clientOf } from "../common/client-info.js";
import { ProjectsService } from "./projects.service.js";

/** Projects, their visibility and shares. Access is decided per project in ProjectsService. */
@Controller("projects")
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  /**
   * The projects the user can see, each with the user's own role: the active ones, or with
   * `?archived=true` the archived ones (C5).
   */
  @Get()
  list(@Auth() auth: AuthContext, @Query("archived") archived?: string): Promise<ProjectInfo[]> {
    return this.projects.list(auth.user.id, { archived: archived === "true" });
  }

  @Post()
  create(
    @Auth() auth: AuthContext,
    @Body({ schema: createProjectRequestSchema }) body: CreateProjectRequest,
  ): Promise<ProjectInfo> {
    return this.projects.create(auth.user.id, body);
  }

  @Get(":id")
  get(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<ProjectDetails> {
    return this.projects.get(auth.user.id, id);
  }

  @Patch(":id")
  update(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateProjectRequestSchema }) body: UpdateProjectRequest,
    @Req() request: Request,
  ): Promise<ProjectInfo> {
    return this.projects.update(auth.user.id, id, body, clientOf(request));
  }

  /** People who can be assigned to tasks of this project. */
  @Get(":id/people")
  people(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<UserSummary[]> {
    return this.projects.people(auth.user.id, id);
  }

  @Put(":id/shares")
  setShares(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: setProjectSharesRequestSchema }) body: SetProjectSharesRequest,
    @Req() request: Request,
  ): Promise<ProjectDetails> {
    return this.projects.setShares(auth.user.id, id, body, clientOf(request));
  }

  @Post(":id/owner")
  @HttpCode(200)
  transferOwnership(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: transferOwnershipRequestSchema }) body: TransferOwnershipRequest,
    @Req() request: Request,
  ): Promise<ProjectDetails> {
    return this.projects.transferOwnership(auth.user.id, id, body.userId, clientOf(request));
  }

  /** Puts the project aside (C5); only its owner. */
  @Post(":id/archive")
  @HttpCode(200)
  archive(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
  ): Promise<ProjectDetails> {
    return this.projects.archive(auth.user.id, id, new Date(), clientOf(request));
  }

  /** Brings an archived project back; only its owner. */
  @Post(":id/restore")
  @HttpCode(200)
  restore(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Req() request: Request,
  ): Promise<ProjectDetails> {
    return this.projects.restore(auth.user.id, id, new Date(), clientOf(request));
  }

  /** Copies the project (C5); who can read it may copy it and owns the copy. */
  @Post(":id/copy")
  copy(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: copyProjectRequestSchema }) body: CopyProjectRequest,
  ): Promise<ProjectInfo> {
    return this.projects.copy(auth.user.id, id, body);
  }
}

/** The user's inbox (B3). */
@Controller("inbox")
export class InboxController {
  constructor(private readonly projects: ProjectsService) {}

  /** The inbox as a list: its id works with the board and task routes like any project. */
  @Get()
  get(@Auth() auth: AuthContext): Promise<ProjectInfo> {
    return this.projects.inbox(auth.user.id);
  }
}

/**
 * The single exception for admins (spec 4.1): hand over a project whose owner is
 * blocked. Admins see the name and the owner of such projects, never their content.
 */
@Roles("ADMIN")
@Controller("admin/projects")
export class AdminProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get("ownerless")
  listOwnerless(): Promise<OwnerlessProject[]> {
    return this.projects.listOwnerless();
  }

  @Post(":id/owner")
  @HttpCode(200)
  transferOwnership(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: transferOwnershipRequestSchema }) body: TransferOwnershipRequest,
    @Req() request: Request,
  ): Promise<OwnerlessProject> {
    return this.projects.adminTransferOwnership(id, body.userId, auth.user.id, clientOf(request));
  }
}
