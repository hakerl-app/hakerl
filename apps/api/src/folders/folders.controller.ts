import {
  type CreateFolderRequest,
  createFolderRequestSchema,
  type FolderInfo,
  type SetProjectFolderRequest,
  setProjectFolderRequestSchema,
  type UpdateFolderRequest,
  updateFolderRequestSchema,
} from "@hakerl/shared";
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { FoldersService } from "./folders.service.js";

/**
 * The signed-in user's own folders (B5). Every answer is the whole list of folders, so the
 * sidebar is up to date after each change.
 */
@Controller()
export class FoldersController {
  constructor(private readonly folders: FoldersService) {}

  @Get("folders")
  list(@Auth() auth: AuthContext): Promise<FolderInfo[]> {
    return this.folders.list(auth.user.id);
  }

  @Post("folders")
  create(
    @Auth() auth: AuthContext,
    @Body({ schema: createFolderRequestSchema }) body: CreateFolderRequest,
  ): Promise<FolderInfo[]> {
    return this.folders.create(auth.user.id, body);
  }

  @Patch("folders/:id")
  update(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateFolderRequestSchema }) body: UpdateFolderRequest,
  ): Promise<FolderInfo[]> {
    return this.folders.update(auth.user.id, id, body);
  }

  @Delete("folders/:id")
  remove(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<FolderInfo[]> {
    return this.folders.remove(auth.user.id, id);
  }

  /** Where the user keeps a project or list. */
  @Put("projects/:id/folder")
  place(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: setProjectFolderRequestSchema }) body: SetProjectFolderRequest,
  ): Promise<FolderInfo[]> {
    return this.folders.place(auth.user.id, id, body.folderId);
  }
}
