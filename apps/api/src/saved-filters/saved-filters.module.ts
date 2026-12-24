import { Module } from "@nestjs/common";

import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { ViewsModule } from "../views/views.module.js";
import { FavoritesService } from "./favorites.service.js";
import { SavedFiltersController } from "./saved-filters.controller.js";
import { SavedFiltersService } from "./saved-filters.service.js";

@Module({
  imports: [ProjectsModule, ViewsModule, LiveEventsModule],
  controllers: [SavedFiltersController],
  providers: [SavedFiltersService, FavoritesService],
})
export class SavedFiltersModule {}
