import type { CreateTeamRequest, TeamInfo, UpdateTeamRequest } from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { type AuditBy, recordAudit } from "../audit/audit-entry.js";
import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { Prisma } from "../generated/prisma/client.js";

const withMembers = {
  members: {
    include: { user: { select: { id: true, name: true, initials: true } } },
    orderBy: { user: { name: "asc" } },
  },
} satisfies Prisma.TeamInclude;

type TeamWithMembers = Prisma.TeamGetPayload<{ include: typeof withMembers }>;

function toTeamInfo(team: TeamWithMembers): TeamInfo {
  return { id: team.id, name: team.name, members: team.members.map((member) => member.user) };
}

/** Maps unique-constraint and missing-row errors of Prisma to API errors. */
function translate(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002")
      throw new ApiError(409, "NAME_TAKEN", "A team with this name already exists");
    if (error.code === "P2003") throw new ApiError(400, "UNKNOWN_USER", "A member does not exist");
    if (error.code === "P2025") throw new ApiError(404, "NOT_FOUND", "Team not found");
  }
  throw error;
}

/** Teams (D1): groups of users that projects can be shared with. */
@Injectable()
export class TeamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly live: LiveEventsService,
  ) {}

  async list(): Promise<TeamInfo[]> {
    const teams = await this.prisma.team.findMany({
      include: withMembers,
      orderBy: { name: "asc" },
    });
    return teams.map(toTeamInfo);
  }

  async create(input: CreateTeamRequest, by: AuditBy = {}): Promise<TeamInfo> {
    const memberIds = [...new Set(input.memberIds)];
    try {
      const team = await this.prisma.$transaction(async (tx) => {
        const made = await tx.team.create({
          data: { name: input.name, members: { create: memberIds.map((userId) => ({ userId })) } },
          include: withMembers,
        });
        await recordAudit(tx, {
          kind: "TEAM_CREATED",
          actorId: by.actorId,
          client: by.client,
          details: { teamId: made.id, memberIds },
        });
        return made;
      });
      return toTeamInfo(team);
    } catch (error) {
      translate(error);
    }
  }

  /** Renames the team and/or replaces its member list. */
  async update(teamId: string, changes: UpdateTeamRequest, by: AuditBy = {}): Promise<TeamInfo> {
    // The members decide who sees the projects shared with the team (D6).
    const projectIds = await this.sharedProjectIds(teamId);
    const before = await this.accessOf(projectIds);
    let team: TeamWithMembers;
    try {
      team = await this.prisma.$transaction(async (tx) => {
        const changed = await tx.team.update({
          where: { id: teamId },
          data: {
            ...(changes.name === undefined ? {} : { name: changes.name }),
            ...(changes.memberIds === undefined
              ? {}
              : {
                  members: {
                    deleteMany: {},
                    create: [...new Set(changes.memberIds)].map((userId) => ({ userId })),
                  },
                }),
          },
          include: withMembers,
        });
        await recordAudit(tx, {
          kind: "TEAM_CHANGED",
          actorId: by.actorId,
          client: by.client,
          details: {
            teamId,
            fields: [
              ...(changes.name === undefined ? [] : ["name"]),
              ...(changes.memberIds === undefined ? [] : ["members"]),
            ],
            ...(changes.memberIds === undefined
              ? {}
              : { memberIds: changed.members.map((member) => member.userId) }),
          },
        });
        return changed;
      });
    } catch (error) {
      translate(error);
    }
    const after = changes.memberIds === undefined ? before : await this.accessOf(projectIds);
    this.live.projects([...before, ...after]);
    return toTeamInfo(team);
  }

  async remove(teamId: string, by: AuditBy = {}): Promise<void> {
    // The shares of the team go with it, and with them its members' access (D6).
    const projectIds = await this.sharedProjectIds(teamId);
    const before = await this.accessOf(projectIds);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.team.deleteMany({ where: { id: teamId } });
      if (count === 0) throw new ApiError(404, "NOT_FOUND", "Team not found");
      await recordAudit(tx, {
        kind: "TEAM_DELETED",
        actorId: by.actorId,
        client: by.client,
        details: { teamId, projectIds },
      });
    });
    this.live.projects([...before, ...(await this.accessOf(projectIds))]);
  }

  /** The projects shared with the team. */
  private async sharedProjectIds(teamId: string): Promise<string[]> {
    const shares = await this.prisma.projectMember.findMany({
      where: { teamId },
      select: { projectId: true },
    });
    return shares.map((share) => share.projectId);
  }

  /** The ids of everybody who has access to one of these projects now. */
  private async accessOf(projectIds: readonly string[]): Promise<string[]> {
    const people = await Promise.all(projectIds.map((id) => this.live.accessOf(id)));
    return people.flat();
  }
}
