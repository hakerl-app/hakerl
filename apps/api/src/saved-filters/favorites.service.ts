import { FAVORITES_PER_USER, type FavoritesInfo } from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";

/**
 * Favorites (G6): each user pins projects and lists to the top of the sidebar. A favorite is
 * personal and changes nothing for anybody else. Only projects the user can see count: one
 * the user lost access to, or one that was archived, drops out, and is back when it returns.
 */
@Injectable()
export class FavoritesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly live: LiveEventsService,
  ) {}

  /** The user's favorites in the order of pinning. */
  async list(userId: string): Promise<FavoritesInfo> {
    const rows = await this.prisma.favorite.findMany({
      where: { userId, project: { ...this.projects.activeWhere(userId), kind: { not: "INBOX" } } },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }, { projectId: "asc" }],
      select: { projectId: true },
    });
    return { projectIds: rows.map((row) => row.projectId) };
  }

  /** Pins a project or list at the end. Pinning it again changes nothing. */
  async pin(userId: string, projectId: string): Promise<FavoritesInfo> {
    await this.requireProject(userId, projectId, true);
    await this.prisma.$transaction(async (tx) => {
      // Pins of one user wait for each other, so that the limit and the order hold.
      await tx.$queryRaw`SELECT 1 FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const pinned = await tx.favorite.findMany({
        where: { userId },
        select: { projectId: true, position: true },
      });
      if (pinned.some((entry) => entry.projectId === projectId)) return;
      const counted = await tx.favorite.count({
        where: {
          userId,
          project: { ...this.projects.activeWhere(userId), kind: { not: "INBOX" } },
        },
      });
      if (counted >= FAVORITES_PER_USER) {
        throw new ApiError(
          400,
          "TOO_MANY_FAVORITES",
          `At most ${String(FAVORITES_PER_USER)} favorites`,
        );
      }
      const last = Math.max(-1, ...pinned.map((entry) => entry.position));
      await tx.favorite.create({ data: { userId, projectId, position: last + 1 } });
    });
    this.live.me(userId);
    return this.list(userId);
  }

  /** Takes a project or list off the favorites. Taking it off again changes nothing. */
  async unpin(userId: string, projectId: string): Promise<FavoritesInfo> {
    await this.requireProject(userId, projectId, false);
    await this.prisma.favorite.deleteMany({ where: { userId, projectId } });
    this.live.me(userId);
    return this.list(userId);
  }

  /** The project must be one the user sees; to pin it, it must be in use, not the inbox. */
  private async requireProject(userId: string, projectId: string, pinning: boolean) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...this.projects.accessibleWhere(userId) },
      select: { kind: true, archivedAt: true },
    });
    // No access looks exactly like "does not exist".
    if (!project) throw new ApiError(404, "NOT_FOUND", "Project not found");
    if (!pinning) return;
    if (project.kind === "INBOX") {
      throw new ApiError(400, "INBOX_FIXED", "The inbox is always in the sidebar");
    }
    if (project.archivedAt !== null) {
      throw new ApiError(409, "PROJECT_ARCHIVED", "The project is archived; restore it first");
    }
  }
}
