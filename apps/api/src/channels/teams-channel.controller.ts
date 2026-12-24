import {
  languageOf,
  type SetTeamsChannelRequest,
  setTeamsChannelSchema,
  type TeamsChannelInfo,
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
  Req,
} from "@nestjs/common";
import type { Request } from "express";

import { recordAudit } from "../audit/audit-entry.js";
import { Auth, type AuthContext, SessionOnly } from "../auth/auth.decorators.js";
import { ApiError } from "../common/api-error.js";
import { clientOf } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";
import { SystemSettingsService } from "../system/system-settings.service.js";
import { SendFailure, TeamsSender } from "./senders.js";
import { teamsCard, teamsTestIntro } from "./teams-card.js";
import { TeamsWebhooks } from "./teams-webhooks.js";

/** How many test messages one owner may send within a minute. */
export const TEAMS_TESTS_PER_MINUTE = 5;

/**
 * The Teams channel of a project (D10). Everybody who may edit sees whether there is one; only
 * the owner sets, removes and tests it, like the visibility. The address never comes back.
 */
// The address of a Teams channel is a secret of the project: not with an access token (F5).
@SessionOnly()
@Controller("projects/:id/teams")
export class TeamsChannelController {
  private readonly recent = new Map<string, number[]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly webhooks: TeamsWebhooks,
    private readonly sender: TeamsSender,
    private readonly system: SystemSettingsService,
    private readonly live: LiveEventsService,
  ) {}

  /** The state of the channel; how the address ends and since when only for the owner. */
  private async describe(projectId: string, owner = true): Promise<TeamsChannelInfo> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { teamsWebhookSealed: true, teamsWebhookHint: true, teamsWebhookSetAt: true },
    });
    return {
      configured: project.teamsWebhookSealed !== null,
      hint: owner ? project.teamsWebhookHint : null,
      setAt: owner ? (project.teamsWebhookSetAt?.toISOString() ?? null) : null,
    };
  }

  /** The owner of a project that is no inbox, or a refusal. */
  private async owner(auth: AuthContext, projectId: string): Promise<{ name: string }> {
    await this.projects.requireRole(auth.user.id, projectId, "OWNER");
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { kind: true, name: true },
    });
    if (project.kind === "INBOX") {
      throw new ApiError(400, "INBOX_FIXED", "The inbox has no Teams channel");
    }
    return project;
  }

  @Get()
  async info(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) projectId: string,
  ): Promise<TeamsChannelInfo> {
    const role = await this.projects.requireRole(auth.user.id, projectId, "EDIT");
    return this.describe(projectId, role === "OWNER");
  }

  @Put()
  async set(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) projectId: string,
    @Body({ schema: setTeamsChannelSchema }) body: SetTeamsChannelRequest,
    @Req() request: Request,
  ): Promise<TeamsChannelInfo> {
    await this.owner(auth, projectId);
    const sealed = this.webhooks.seal(body.url);
    await this.prisma.$transaction(async (tx) => {
      await tx.project.update({
        where: { id: projectId },
        data: {
          teamsWebhookSealed: sealed,
          teamsWebhookHint: body.url.slice(-4),
          teamsWebhookSetAt: new Date(),
        },
      });
      // That an address was set, never the address: it is a secret of the channel.
      await recordAudit(tx, {
        kind: "TEAMS_CHANNEL",
        actorId: auth.user.id,
        projectId,
        client: clientOf(request),
        details: { set: true },
      });
    });
    this.live.projects(await this.live.accessOf(projectId));
    return this.describe(projectId);
  }

  @Delete()
  async remove(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) projectId: string,
    @Req() request: Request,
  ): Promise<TeamsChannelInfo> {
    await this.owner(auth, projectId);
    await this.prisma.$transaction(async (tx) => {
      await tx.project.update({
        where: { id: projectId },
        data: { teamsWebhookSealed: null, teamsWebhookHint: null, teamsWebhookSetAt: null },
      });
      await recordAudit(tx, {
        kind: "TEAMS_CHANNEL",
        actorId: auth.user.id,
        projectId,
        client: clientOf(request),
        details: { set: false },
      });
    });
    this.live.projects(await this.live.accessOf(projectId));
    return this.describe(projectId);
  }

  /** "Test-Nachricht senden": one card into the channel, at most five a minute. */
  @Post("test")
  @HttpCode(200)
  async test(
    @Auth() auth: AuthContext,
    @Param("id", ParseUUIDPipe) projectId: string,
  ): Promise<{ sent: true }> {
    const project = await this.owner(auth, projectId);
    const now = Date.now();
    const lately = (this.recent.get(auth.user.id) ?? []).filter((at) => now - at < 60_000);
    if (lately.length >= TEAMS_TESTS_PER_MINUTE) {
      throw new ApiError(429, "TEAMS_TEST_RATE_LIMITED", "Too many test messages within a minute");
    }
    this.recent.set(auth.user.id, [...lately, now]);
    const stored = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { teamsWebhookSealed: true },
    });
    const url = stored.teamsWebhookSealed ? this.webhooks.open(stored.teamsWebhookSealed) : null;
    if (url === null) throw new ApiError(409, "TEAMS_NOT_SET_UP", "No Teams channel is set up");
    const publicUrl = await this.system.publicUrl();
    // Only the owner gets here: the channel speaks their language (J8).
    const language = languageOf(auth.user.language);
    try {
      await this.sender.post(
        url,
        teamsCard({
          projectName: project.name,
          language,
          intro: teamsTestIntro(language),
          lines: [],
          link: publicUrl ? `${publicUrl}/projects/${projectId}` : null,
        }),
      );
    } catch (error) {
      const reason = error instanceof SendFailure ? error.reason : "send failed";
      throw new ApiError(502, "TEAMS_TEST_FAILED", "The test message did not go out", { reason });
    }
    return { sent: true };
  }
}
