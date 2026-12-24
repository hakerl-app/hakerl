import {
  type AiElaborateBody,
  type AiRefineBody,
  aiElaborateBodySchema,
  aiRefineBodySchema,
  type AiCallPage,
  aiMonthSchema,
  type AiProjectRequest,
  aiProjectRequestSchema,
  type AiCheck,
  type AiSettingsInfo,
  type AiStatus,
  type AiUsage,
  type ApplyElaborationRequest,
  applyElaborationRequestSchema,
  type ApplyShredRequest,
  applyShredRequestSchema,
  aiHandoverRequestSchema,
  type ApplyHandoverRequest,
  applyHandoverRequestSchema,
  type HandedOver,
  type UserSummary,
  type ApplyMergeRequest,
  applyMergeRequestSchema,
  type MergeResult,
  type MergeUndo,
  mergeUndoSchema,
  type AiTasksFromTextRequest,
  aiTasksFromTextRequestSchema,
  type CreatedFromDrafts,
  type CreateTasksFromDraftsRequest,
  createTasksFromDraftsRequestSchema,
  type AiExtendRequest,
  aiExtendRequestSchema,
  type ApplyExtendRequest,
  applyExtendRequestSchema,
  type CreateProjectFromDraftRequest,
  createProjectFromDraftRequestSchema,
  type ProjectAiInfo,
  type ProjectInfo,
  type SetAiKeyRequest,
  setAiKeyRequestSchema,
  type SetProjectAiRequest,
  setProjectAiRequestSchema,
  type TaskDetails,
  type UpdateAiSettingsRequest,
  updateAiSettingsRequestSchema,
} from "@hakerl/shared";
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";

import { Auth, type AuthContext, Roles } from "../auth/auth.decorators.js";
import { recordAudit } from "../audit/audit-entry.js";
import { ApiError } from "../common/api-error.js";
import { clientOf } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { MergeService } from "../tasks/merge.service.js";
import { TasksService } from "../tasks/tasks.service.js";
import { AiCheckService } from "./ai-check.service.js";
import { AiBudgetService } from "./ai-budget.service.js";
import { AiFunctionsService } from "./ai-functions.service.js";
import { AiSettingsService } from "./ai-settings.service.js";
import { streamAi } from "./ai-stream.js";
import { HandoverService } from "./handover.service.js";
import { readImage } from "./image.js";
import { AiUsageService } from "./ai-usage.service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The AI settings (K6): for admins the settings of the installation, for the owner of a
 * project its own switch, and for everybody the answer whether the AI can be used.
 */
@Controller()
export class AiController {
  constructor(
    private readonly settings: AiSettingsService,
    private readonly projects: ProjectsService,
    private readonly prisma: PrismaService,
    private readonly functions: AiFunctionsService,
    private readonly tasks: TasksService,
    private readonly usage: AiUsageService,
    private readonly budget: AiBudgetService,
    private readonly checks: AiCheckService,
    private readonly merges: MergeService,
    private readonly handovers: HandoverService,
    private readonly live: LiveEventsService,
  ) {}

  @Roles("ADMIN")
  @Get("ai/settings")
  info(): Promise<AiSettingsInfo> {
    return this.settings.info();
  }

  @Roles("ADMIN")
  @Put("ai/settings")
  async update(
    @Auth() auth: AuthContext,
    @Body({ schema: updateAiSettingsRequestSchema }) body: UpdateAiSettingsRequest,
    @Req() request: Request,
  ): Promise<AiSettingsInfo> {
    const info = await this.settings.update(body, {
      actorId: auth.user.id,
      client: clientOf(request),
    });
    // A lower budget can make the month "reached" without any further call.
    await this.budget.tell();
    return info;
  }

  /** Stores the API key. The answer, like every other, does not carry it. */
  @Roles("ADMIN")
  @Put("ai/settings/key")
  setKey(
    @Auth() auth: AuthContext,
    @Body({ schema: setAiKeyRequestSchema }) body: SetAiKeyRequest,
    @Req() request: Request,
  ): Promise<AiSettingsInfo> {
    return this.settings.setKey(body.apiKey, { actorId: auth.user.id, client: clientOf(request) });
  }

  @Roles("ADMIN")
  @Delete("ai/settings/key")
  removeKey(@Auth() auth: AuthContext, @Req() request: Request): Promise<AiSettingsInfo> {
    return this.settings.removeKey({ actorId: auth.user.id, client: clientOf(request) });
  }

  /** "Verbindung prüfen" (I12): asks every model in use for one word. */
  @Roles("ADMIN")
  @Post("ai/settings/check")
  @HttpCode(200)
  check(@Auth() auth: AuthContext, @Req() request: Request): Promise<AiCheck> {
    return this.checks.run({ actorId: auth.user.id, client: clientOf(request) });
  }

  /**
   * K7: what the AI was used for in a month: sums in all, per person and per function. The
   * month is the one of the budget ("YYYY-MM", UTC); without it the running month.
   */
  @Roles("ADMIN")
  @Get("ai/usage")
  usageOf(@Query("month") month?: string): Promise<AiUsage> {
    return this.usage.month(monthOf(month));
  }

  /** K7: the log of calls of a month, newest first; `before` continues a page. */
  @Roles("ADMIN")
  @Get("ai/usage/calls")
  callsOf(@Query("month") month?: string, @Query("before") before?: string): Promise<AiCallPage> {
    if (before !== undefined && !UUID.test(before)) {
      throw new ApiError(400, "INVALID_INPUT", "Not the id of a call");
    }
    return this.usage.calls(monthOf(month), before);
  }

  /**
   * Whether the signed-in user can use the AI: in general, or with `projectId` for the tasks
   * of one project the user can see.
   */
  @Get("ai/status")
  async status(
    @Auth() auth: AuthContext,
    @Query("projectId") projectId?: string,
  ): Promise<AiStatus> {
    if (projectId === undefined) return this.settings.status(auth.user, null);
    if (!UUID.test(projectId)) throw new ApiError(400, "INVALID_INPUT", "Not a project id");
    await this.projects.requireRole(auth.user.id, projectId, "READ");
    return this.settings.status(auth.user, projectId);
  }

  /** The AI switch of a project, for everybody who can see the project. */
  @Get("projects/:id/ai")
  async projectAi(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<ProjectAiInfo> {
    const role = await this.projects.requireRole(auth.user.id, id, "READ");
    return this.describe(id, mayChange(auth, role));
  }

  /** Switches the AI on or off for a project: its owner, or an admin who can edit it. */
  @Put("projects/:id/ai")
  async setProjectAi(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: setProjectAiRequestSchema }) body: SetProjectAiRequest,
    @Req() request: Request,
  ): Promise<ProjectAiInfo> {
    // "Bearbeiten" at least: an archived project is read-only for everybody.
    const role = await this.projects.requireRole(auth.user.id, id, "EDIT");
    if (!mayChange(auth, role)) {
      throw new ApiError(403, "FORBIDDEN", "Only the owner or an admin changes the AI switch");
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.project.update({ where: { id }, data: { aiEnabled: body.enabled } });
      await recordAudit(tx, {
        kind: "PROJECT_AI",
        actorId: auth.user.id,
        projectId: id,
        client: clientOf(request),
        details: { enabled: body.enabled },
      });
    });
    // The AI buttons of its board and tasks follow the switch (D6).
    this.live.project(id);
    return this.describe(id, true);
  }

  /**
   * K3: sums up a task the user can see. The answer is streamed, one JSON document per line
   * (AiStreamEvent). Like every AI call it is counted against the daily limit and the budget.
   */
  @Post("ai/tasks/:id/summary")
  async summary(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: aiRefineBodySchema }) body: AiRefineBody,
    @Res() response: Response,
  ): Promise<void> {
    await streamAi(response, (signal, onDelta) =>
      this.functions.summarize({ user: auth.user, signal, onDelta, refine: body?.refine }, id),
    );
  }

  /**
   * K1: works out a task the user may change into a plan. Streamed like every AI answer.
   * With "web" the AI may search the web for it (K10), if the admin allows that.
   * Nothing is changed by this call.
   */
  @Post("ai/tasks/:id/elaborate")
  async elaborate(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: aiElaborateBodySchema }) body: AiElaborateBody,
    @Res() response: Response,
  ): Promise<void> {
    await streamAi(response, (signal, onDelta, _onContext, onSearch) =>
      this.functions.elaborate(
        { user: auth.user, signal, onDelta, refine: body?.refine },
        id,
        body?.web ? { onSearch } : null,
      ),
    );
  }

  /**
   * K11: breaks a task the user may change down into small steps with minutes. Streamed
   * like every AI answer. Nothing is changed by this call.
   */
  @Post("ai/tasks/:id/shred")
  async shred(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: aiRefineBodySchema }) body: AiRefineBody,
    @Res() response: Response,
  ): Promise<void> {
    await streamAi(response, (signal, onDelta) =>
      this.functions.shred({ user: auth.user, signal, onDelta, refine: body?.refine }, id),
    );
  }

  /**
   * K11: takes over the chosen steps as checklist items below the ones there are, with
   * their minutes. No AI call: the steps come from the user's own screen, edited as they
   * liked.
   */
  @Post("ai/tasks/:id/shred/apply")
  @HttpCode(200)
  applyShred(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: applyShredRequestSchema }) body: ApplyShredRequest,
  ): Promise<TaskDetails> {
    return this.tasks.addSteps(
      auth.user.id,
      id,
      body.schritte.map((step) => ({ title: step.titel, minutes: step.minuten })),
    );
  }

  /**
   * K15: looks for stumbling blocks of a task the user may change. Streamed like every AI
   * answer. Nothing is changed: a hint becomes a checklist item or a comment through the
   * usual ways, when the user says so.
   */
  @Post("ai/tasks/:id/risk")
  async risk(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: aiRefineBodySchema }) body: AiRefineBody,
    @Res() response: Response,
  ): Promise<void> {
    await streamAi(response, (signal, onDelta) =>
      this.functions.risk({ user: auth.user, signal, onDelta, refine: body?.refine }, id),
    );
  }

  /** K16: whom the user can hand over to: everybody who shares a project with them. */
  @Get("ai/handover/people")
  handoverPeople(@Auth() auth: AuthContext): Promise<UserSummary[]> {
    return this.handovers.people(auth.user.id);
  }

  /**
   * K16: the report of a handover, streamed like every AI answer; ahead of it come the tasks
   * it is about. Nothing is changed by this call.
   */
  @Post("ai/handover")
  async handover(
    @Auth() auth: AuthContext,
    @Body({ schema: aiHandoverRequestSchema }) body: z.output<typeof aiHandoverRequestSchema>,
    @Res() response: Response,
  ): Promise<void> {
    await streamAi(response, (signal, onDelta, onContext) =>
      this.handovers.propose({ user: auth.user, signal, onDelta }, body, onContext),
    );
  }

  /** K16: "Übergeben": a comment on each chosen task, and the deputy as responsible. No AI call. */
  @Post("ai/handover/apply")
  @HttpCode(200)
  applyHandover(
    @Auth() auth: AuthContext,
    @Body({ schema: applyHandoverRequestSchema }) body: ApplyHandoverRequest,
  ): Promise<HandedOver> {
    return this.handovers.apply(auth.user, body);
  }

  /**
   * K14: proposes one task out of two; :id is the target, :sourceId the task that goes into
   * it. Streamed like every AI answer. Nothing is changed by this call.
   */
  @Post("ai/tasks/:id/merge/:sourceId")
  async merge(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("sourceId", ParseUUIDPipe) sourceId: string,
    @Body({ schema: aiRefineBodySchema }) body: AiRefineBody,
    @Res() response: Response,
  ): Promise<void> {
    await streamAi(response, (signal, onDelta) =>
      this.functions.merge(
        { user: auth.user, signal, onDelta, refine: body?.refine },
        id,
        sourceId,
      ),
    );
  }

  /** K14: merges the two as the user confirmed the proposal. No AI call. */
  @Post("ai/tasks/:id/merge/:sourceId/apply")
  @HttpCode(200)
  applyMerge(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("sourceId", ParseUUIDPipe) sourceId: string,
    @Body({ schema: applyMergeRequestSchema }) body: ApplyMergeRequest,
  ): Promise<MergeResult> {
    return this.merges.apply(auth.user, id, sourceId, body);
  }

  /** K14, G5: "Rückgängig" after a merge: both tasks as they were. */
  @Post("ai/tasks/:id/merge/:sourceId/undo")
  @HttpCode(200)
  undoMerge(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("sourceId", ParseUUIDPipe) sourceId: string,
    @Body({ schema: mergeUndoSchema }) body: MergeUndo,
  ): Promise<TaskDetails> {
    return this.merges.undo(auth.user, id, sourceId, body);
  }

  /**
   * K12: finds the tasks in a text. Streamed like every AI answer. Nothing is created by
   * this call.
   */
  @Post("ai/tasks-from-text")
  async tasksFromText(
    @Auth() auth: AuthContext,
    @Body({ schema: aiTasksFromTextRequestSchema }) body: AiTasksFromTextRequest,
    @Res() response: Response,
  ): Promise<void> {
    await streamAi(response, (signal, onDelta) =>
      this.functions.tasksFromText({ user: auth.user, signal, onDelta, refine: body.refine }, body),
    );
  }

  /**
   * K13: finds the tasks in a picture. The body of the request is the picture itself (PNG,
   * JPEG or WebP, at most 5 MB); the target comes in the query: ?projectId=… (none for the
   * inbox). Streamed like every AI answer. Nothing is created or stored by this call.
   */
  @Post("ai/tasks-from-image")
  async tasksFromImage(
    @Auth() auth: AuthContext,
    @Query("projectId") projectId: unknown,
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    const target =
      projectId === undefined || projectId === ""
        ? null
        : z.uuid().safeParse(projectId).success
          ? (projectId as string)
          : undefined;
    if (target === undefined) throw new ApiError(400, "INVALID_INPUT", "Not a project");
    const length = Number(request.headers["content-length"]);
    await streamAi(response, (signal, onDelta) =>
      this.functions.tasksFromImage({ user: auth.user, signal, onDelta }, target, () =>
        readImage(request, Number.isFinite(length) ? length : undefined),
      ),
    );
  }

  /**
   * K12, K13: creates the tasks the user chose, as they edited them, in the target. No AI
   * call: the text comes from the user's own screen. The right is checked at the target.
   */
  @Post("ai/tasks-from/apply")
  applyTasksFrom(
    @Auth() auth: AuthContext,
    @Body({ schema: createTasksFromDraftsRequestSchema }) body: CreateTasksFromDraftsRequest,
  ): Promise<CreatedFromDrafts> {
    return this.tasks.createFromDrafts(auth.user, body.projectId, body.tasks);
  }

  /**
   * K2: drafts a project from a short description. Streamed like every AI answer. Nothing
   * is created by this call.
   */
  @Post("ai/project")
  async project(
    @Auth() auth: AuthContext,
    @Body({ schema: aiProjectRequestSchema }) body: AiProjectRequest,
    @Res() response: Response,
  ): Promise<void> {
    await streamAi(response, (signal, onDelta) =>
      this.functions.project({ user: auth.user, signal, onDelta, refine: body.refine }, body),
    );
  }

  /**
   * K5: creates the project of a draft as the user left it: board, columns, tasks with
   * dates and checklist items, milestones. No AI call: everybody who may create a project
   * may do this, and the text comes from their own screen.
   */
  @Post("ai/project/apply")
  applyProject(
    @Auth() auth: AuthContext,
    @Body({ schema: createProjectFromDraftRequestSchema }) body: CreateProjectFromDraftRequest,
  ): Promise<ProjectInfo> {
    return this.projects.createFromDraft(auth.user.id, body);
  }

  /**
   * K18: proposes further tasks for a project or list that exists. Streamed like every AI
   * answer. Nothing is created by this call.
   */
  @Post("ai/projects/:id/extend")
  async extend(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: aiExtendRequestSchema }) body: AiExtendRequest,
    @Res() response: Response,
  ): Promise<void> {
    await streamAi(response, (signal, onDelta) =>
      this.functions.extend({ user: auth.user, signal, onDelta, refine: body.refine }, id, body),
    );
  }

  /**
   * K18, K5: creates the tasks the user chose, as they edited them, all or none. No AI call:
   * the text comes from the user's own screen.
   */
  @Post("ai/projects/:id/extend/apply")
  applyExtend(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: applyExtendRequestSchema }) body: ApplyExtendRequest,
  ): Promise<CreatedFromDrafts> {
    return this.tasks.createForProject(auth.user, id, body.tasks);
  }

  /** K19: reports how a project or list stands. Streamed; it changes nothing. */
  @Post("ai/projects/:id/status")
  async projectStatus(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: aiRefineBodySchema }) body: AiRefineBody,
    @Res() response: Response,
  ): Promise<void> {
    await streamAi(response, (signal, onDelta) =>
      this.functions.projectStatus({ user: auth.user, signal, onDelta, refine: body?.refine }, id),
    );
  }

  /**
   * K4: proposes a plan for today from the open tasks of the signed-in user. Streamed like
   * every AI answer; ahead of it come the tasks the answer refers to. Nothing is changed by
   * this call: the plan is taken over with PUT /api/my-day/plan.
   */
  @Post("ai/day-plan")
  async dayPlan(
    @Auth() auth: AuthContext,
    @Body({ schema: aiRefineBodySchema }) body: AiRefineBody,
    @Res() response: Response,
  ): Promise<void> {
    await streamAi(response, (signal, onDelta, onContext) =>
      this.functions.dayPlan({ user: auth.user, signal, onDelta, refine: body?.refine }, onContext),
    );
  }

  /**
   * K5: takes over what the user kept of a suggestion for a task: steps as checklist items,
   * the rest as text at the end of the description. No AI call: the text comes from the
   * user's own screen, edited as they liked.
   */
  @Post("ai/tasks/:id/elaborate/apply")
  @HttpCode(200)
  applyElaboration(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) id: string,
    @Body({ schema: applyElaborationRequestSchema }) body: ApplyElaborationRequest,
  ): Promise<TaskDetails> {
    return this.tasks.applySuggestion(auth.user.id, id, body);
  }

  private async describe(id: string, canChange: boolean): Promise<ProjectAiInfo> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id },
      select: { aiEnabled: true },
    });
    return { enabled: project.aiEnabled, canChange };
  }
}

/** The month of a request: "YYYY-MM", or nothing for the running one. */
function monthOf(month: string | undefined): string | undefined {
  if (month !== undefined && !aiMonthSchema.safeParse(month).success) {
    throw new ApiError(400, "INVALID_INPUT", "Not a month");
  }
  return month;
}

/** The owner of the project, or an admin who may edit it, changes its AI switch. */
function mayChange(auth: AuthContext, role: string): boolean {
  return role === "OWNER" || (auth.user.role === "ADMIN" && role === "EDIT");
}
