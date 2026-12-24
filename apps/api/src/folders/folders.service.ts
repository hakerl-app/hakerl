import {
  type CreateFolderRequest,
  type FolderInfo,
  FOLDERS_PER_USER,
  type UpdateFolderRequest,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { ProjectsService } from "../projects/projects.service.js";

const inOrder = [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }] as const;

/**
 * Folders (B5): each user groups projects and lists in the sidebar in their own folders.
 *
 * Every query is bound to the user's own id: somebody else's folder does not exist for them
 * (404). A folder names only projects the user can see (spec 4.1); a project the user
 * lost access to simply drops out, and is back in its folder when the access returns.
 */
@Injectable()
export class FoldersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly live: LiveEventsService,
  ) {}

  /** The user's folders in the order set by hand. */
  async list(userId: string): Promise<FolderInfo[]> {
    const folders = await this.prisma.folder.findMany({
      where: { userId },
      orderBy: [...inOrder],
      include: {
        items: {
          // Archived projects are off the sidebar; they keep their folder for their return.
          where: { project: { ...this.projects.activeWhere(userId), kind: { not: "INBOX" } } },
          orderBy: [{ project: { name: "asc" } }, { projectId: "asc" }],
          select: { projectId: true },
        },
      },
    });
    return folders.map((folder) => ({
      id: folder.id,
      name: folder.name,
      collapsed: folder.collapsed,
      projectIds: folder.items.map((item) => item.projectId),
    }));
  }

  /** Adds a folder at the end. */
  async create(userId: string, input: CreateFolderRequest): Promise<FolderInfo[]> {
    await this.changing(userId, async (tx) => {
      const folders = await tx.folder.findMany({
        where: { userId },
        select: { name: true, position: true },
      });
      if (folders.length >= FOLDERS_PER_USER) {
        throw new ApiError(400, "TOO_MANY_FOLDERS", `At most ${FOLDERS_PER_USER} folders`);
      }
      this.requireFreeName(folders, input.name);
      const last = Math.max(-1, ...folders.map((folder) => folder.position));
      await tx.folder.create({ data: { userId, name: input.name, position: last + 1 } });
    });
    return this.list(userId);
  }

  /**
   * Runs a change to the user's folders. Changes of one user wait for each other, so that the
   * limit, the unique names and the order hold also when two requests come at the same moment
   * (two windows, a repeated request). The database guards the names as well. Once the
   * change has committed, the user's other tabs and devices hear of it.
   */
  private async changing(
    userId: string,
    change: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
        await change(tx);
      });
      this.live.me(userId);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ApiError(409, "NAME_TAKEN", "A folder with this name exists already");
      }
      throw error;
    }
  }

  /** Renames a folder, opens or closes it, or moves it to another place. */
  async update(
    userId: string,
    folderId: string,
    changes: UpdateFolderRequest,
  ): Promise<FolderInfo[]> {
    await this.changing(userId, async (tx) => {
      const folders = await tx.folder.findMany({
        where: { userId },
        orderBy: [...inOrder],
        select: { id: true, name: true, position: true },
      });
      const folder = folders.find((entry) => entry.id === folderId);
      if (!folder) throw new ApiError(404, "NOT_FOUND", "Folder not found");
      if (changes.name !== undefined) {
        this.requireFreeName(
          folders.filter((entry) => entry.id !== folderId),
          changes.name,
        );
      }
      await tx.folder.update({
        where: { id: folderId },
        data: {
          ...(changes.name === undefined ? {} : { name: changes.name }),
          ...(changes.collapsed === undefined ? {} : { collapsed: changes.collapsed }),
        },
      });
      if (changes.position === undefined) return;
      const others = folders.filter((entry) => entry.id !== folderId);
      const next = [
        ...others.slice(0, changes.position),
        folder,
        ...others.slice(changes.position),
      ];
      for (const [position, entry] of next.entries()) {
        if (entry.position === position) continue;
        await tx.folder.update({ where: { id: entry.id }, data: { position } });
      }
    });
    return this.list(userId);
  }

  /** Removes a folder. Its projects and lists stay; they are just in no folder any more. */
  async remove(userId: string, folderId: string): Promise<FolderInfo[]> {
    const { count } = await this.prisma.folder.deleteMany({ where: { id: folderId, userId } });
    if (count === 0) throw new ApiError(404, "NOT_FOUND", "Folder not found");
    this.live.me(userId);
    return this.list(userId);
  }

  /**
   * Puts a project or list into one of the user's folders, or takes it out (null). Seeing the
   * project is enough: the folder is personal and changes nothing for anybody else.
   */
  async place(userId: string, projectId: string, folderId: string | null): Promise<FolderInfo[]> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...this.projects.accessibleWhere(userId) },
      select: { kind: true },
    });
    // No access looks exactly like "does not exist".
    if (!project) throw new ApiError(404, "NOT_FOUND", "Project not found");
    if (project.kind === "INBOX") {
      throw new ApiError(400, "INBOX_FIXED", "The inbox cannot be put into a folder");
    }
    if (folderId === null) {
      await this.prisma.folderItem.deleteMany({ where: { userId, projectId } });
      this.live.me(userId);
      return this.list(userId);
    }
    const folder = await this.prisma.folder.findFirst({
      where: { id: folderId, userId },
      select: { id: true },
    });
    if (!folder) throw new ApiError(404, "NOT_FOUND", "Folder not found");
    await this.prisma.folderItem.upsert({
      where: { userId_projectId: { userId, projectId } },
      create: { userId, projectId, folderId },
      update: { folderId },
    });
    this.live.me(userId);
    return this.list(userId);
  }

  /** Two folders of one user never share a name, whatever the letter case. */
  private requireFreeName(folders: readonly { name: string }[], name: string): void {
    const wanted = name.toLocaleLowerCase("de");
    if (folders.some((folder) => folder.name.toLocaleLowerCase("de") === wanted)) {
      throw new ApiError(409, "NAME_TAKEN", "A folder with this name exists already");
    }
  }
}
