import { isViewId, type SidebarCounts, type ViewTask } from "@hakerl/shared";
import { Controller, Get, Param } from "@nestjs/common";

import { Auth, type AuthContext } from "../auth/auth.decorators.js";
import { ApiError } from "../common/api-error.js";
import { ViewsService } from "./views.service.js";

/** The fixed views (B2): the user's own tasks across all projects they can see. */
@Controller("views")
export class ViewsController {
  constructor(private readonly views: ViewsService) {}

  /** How many tasks each view holds. */
  @Get("counts")
  counts(@Auth() auth: AuthContext): Promise<SidebarCounts> {
    return this.views.counts(auth.user);
  }

  /** The tasks of the Eisenhower matrix (B10). Declared before ":view". */
  @Get("matrix")
  matrix(@Auth() auth: AuthContext): Promise<ViewTask[]> {
    return this.views.matrix(auth.user);
  }

  @Get(":view")
  list(@Auth() auth: AuthContext, @Param("view") view: string): Promise<ViewTask[]> {
    if (!isViewId(view)) throw new ApiError(404, "NOT_FOUND", "No such view");
    return this.views.list(auth.user, view);
  }
}
