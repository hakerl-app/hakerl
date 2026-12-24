import {
  createSavedFilterRequestSchema,
  type FavoritesInfo,
  type SavedFilterInfo,
  updateSavedFilterRequestSchema,
  type ViewTask,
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
import { FavoritesService } from "./favorites.service.js";
import {
  type CreateSavedFilter,
  SavedFiltersService,
  type UpdateSavedFilter,
} from "./saved-filters.service.js";

/**
 * The signed-in user's saved filters (B7) and favorites (G6). Every change answers with the
 * whole list, so the sidebar is up to date after it.
 */
@Controller()
export class SavedFiltersController {
  constructor(
    private readonly filters: SavedFiltersService,
    private readonly favorites: FavoritesService,
  ) {}

  @Get("saved-filters")
  list(@Auth() auth: AuthContext): Promise<SavedFilterInfo[]> {
    return this.filters.list(auth.user.id);
  }

  @Post("saved-filters")
  create(
    @Auth() auth: AuthContext,
    @Body({ schema: createSavedFilterRequestSchema }) body: CreateSavedFilter,
  ): Promise<SavedFilterInfo[]> {
    return this.filters.create(auth.user.id, body);
  }

  @Patch("saved-filters/:id")
  update(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: updateSavedFilterRequestSchema }) body: UpdateSavedFilter,
  ): Promise<SavedFilterInfo[]> {
    return this.filters.update(auth.user.id, id, body);
  }

  @Delete("saved-filters/:id")
  remove(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<SavedFilterInfo[]> {
    return this.filters.remove(auth.user.id, id);
  }

  /** The open tasks the filter finds, with their projects, like a fixed view. */
  @Get("saved-filters/:id/tasks")
  tasks(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<ViewTask[]> {
    return this.filters.tasks(auth.user, id);
  }

  @Get("favorites")
  listFavorites(@Auth() auth: AuthContext): Promise<FavoritesInfo> {
    return this.favorites.list(auth.user.id);
  }

  @Put("projects/:id/favorite")
  pin(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<FavoritesInfo> {
    return this.favorites.pin(auth.user.id, id);
  }

  @Delete("projects/:id/favorite")
  unpin(@Auth() auth: AuthContext, @Param("id", ParseUUIDPipe) id: string): Promise<FavoritesInfo> {
    return this.favorites.unpin(auth.user.id, id);
  }
}
