import { Module } from "@nestjs/common";

import { CommentsModule } from "../comments/comments.module.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { ProjectsModule } from "../projects/projects.module.js";
import { TasksModule } from "../tasks/tasks.module.js";
import { AutomationService } from "./automation.service.js";
import { ButtonsController } from "./buttons.controller.js";
import { ButtonsService } from "./buttons.service.js";
import { FormsController } from "./forms.controller.js";
import { FormsService } from "./forms.service.js";
import { RuleRunsJob } from "./rule-runs.job.js";
import { RuleRunsService } from "./rule-runs.service.js";
import { RulesController } from "./rules.controller.js";
import { RulesService } from "./rules.service.js";
import { TimeRulesJob } from "./time-rules.job.js";
import { TimeRulesService } from "./time-rules.service.js";

/** Buttons, rules and the form of a project (E3, E4, E5, spec 4.20). */
@Module({
  imports: [TasksModule, CommentsModule, ProjectsModule, LiveEventsModule],
  controllers: [ButtonsController, RulesController, FormsController],
  providers: [
    AutomationService,
    ButtonsService,
    RulesService,
    RuleRunsService,
    RuleRunsJob,
    TimeRulesService,
    TimeRulesJob,
    FormsService,
  ],
  exports: [AutomationService, ButtonsService, RulesService, RuleRunsService],
})
export class AutomationModule {}
