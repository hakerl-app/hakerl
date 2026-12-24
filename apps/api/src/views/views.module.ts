import { Module } from "@nestjs/common";

import { ProjectsModule } from "../projects/projects.module.js";
import { ViewsController } from "./views.controller.js";
import { ViewsService } from "./views.service.js";

@Module({
  imports: [ProjectsModule],
  controllers: [ViewsController],
  providers: [ViewsService],
  exports: [ViewsService],
})
export class ViewsModule {}
