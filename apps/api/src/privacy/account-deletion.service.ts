import { type SharedProjectRef, TEMPLATE_NAME_MAX } from "@hakerl/shared";
import { Injectable, Logger } from "@nestjs/common";

import { AttachmentsStorage } from "../attachments/attachments.storage.js";
import { auditData } from "../audit/audit-entry.js";
import type { ClientInfo } from "../common/client-info.js";
import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { LiveHub } from "../live/live-hub.js";
import { scrubAccount } from "./scrub.js";

/** What the deletion leaves to do after the commit. */
interface Deleted {
  readonly files: string[];
  readonly projects: string[];
}

/**
 * The deletion of an account (I6, spec 4.17), by an admin, of a blocked account. Not
 * the own one and not the last admin. A project of the user that others can see (visibility
 * "Team", shared with a person or a team) must get a new owner first; the refusal names it.
 *
 * In one transaction: the user's inbox and own projects and lists with their tasks; private
 * templates (templates for the team go to the admin); every row of the user (sessions,
 * tokens, folders, filters, …, by the foreign keys); creator and author elsewhere become
 * empty (step 13); the user's name and id leave the history, filters, templates and the
 * audit log, whose entries keep kind and time. The files of the deleted tasks go afterwards.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: AttachmentsStorage,
    private readonly live: LiveEventsService,
    private readonly hub: LiveHub,
  ) {}

  /**
   * @param confirmName the name of the account as the admin typed it, as a confirmation
   * @throws ApiError OWN_ACCOUNT, NOT_FOUND, USER_NOT_BLOCKED, NAME_MISMATCH, LAST_ADMIN,
   *   USER_HAS_SHARED_PROJECTS (with `projects`)
   */
  async delete(
    adminId: string,
    userId: string,
    confirmName: string,
    client: ClientInfo = {},
  ): Promise<void> {
    if (userId === adminId) {
      throw new ApiError(400, "OWN_ACCOUNT", "Admins cannot delete their own account");
    }
    const done = await this.prisma.$transaction(
      (tx) => this.deleteIn(tx, adminId, userId, confirmName, client),
      { timeout: 120_000, maxWait: 10_000 },
    );
    for (const key of done.files) {
      try {
        await this.storage.remove(key);
      } catch (error) {
        // The row is gone; a file left behind is found by the cleanup of stray files.
        this.logger.warn(`File ${key} of a deleted account stays: ${String(error)}`);
      }
    }
    this.hub.closeUser(userId);
    // The boards where the user was responsible, made or wrote something show it at once.
    for (const projectId of done.projects) this.live.project(projectId);
  }

  private async deleteIn(
    tx: Prisma.TransactionClient,
    adminId: string,
    userId: string,
    confirmName: string,
    client: ClientInfo,
  ): Promise<Deleted> {
    // The row of the user decides: of two deletions at once only one finds it.
    const [user] = await tx.$queryRaw<{ name: string; role: string; disabled_at: Date | null }[]>`
      SELECT name, role, disabled_at FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
    if (!user) throw new ApiError(404, "NOT_FOUND", "User not found");
    if (!user.disabled_at) {
      throw new ApiError(409, "USER_NOT_BLOCKED", "Only a blocked account can be deleted");
    }
    if (user.name.trim() !== confirmName.trim()) {
      throw new ApiError(400, "NAME_MISMATCH", "The name does not match the account");
    }
    if (user.role === "ADMIN" && (await tx.user.count({ where: { role: "ADMIN" } })) <= 1) {
      throw new ApiError(400, "LAST_ADMIN", "The last admin cannot be deleted");
    }

    // Own projects, locked: a share that comes in now waits for the end of the deletion.
    await tx.$queryRaw`SELECT id FROM projects WHERE owner_id = ${userId}::uuid FOR UPDATE`;
    const owned = await tx.project.findMany({
      where: { ownerId: userId },
      select: {
        id: true,
        name: true,
        kind: true,
        visibility: true,
        _count: { select: { members: true } },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    const shared: SharedProjectRef[] = owned
      .filter(
        (project) =>
          project.kind !== "INBOX" && (project.visibility === "TEAM" || project._count.members > 0),
      )
      .map((project) => ({ id: project.id, name: project.name }));
    if (shared.length > 0) {
      throw new ApiError(
        409,
        "USER_HAS_SHARED_PROJECTS",
        "Shared projects need a new owner first",
        { projects: shared },
      );
    }
    const ownedIds = owned.map((project) => project.id);

    // Who sees a change afterwards: the boards the user worked on, and the people there.
    const touched = await tx.task.findMany({
      where: {
        projectId: { notIn: ownedIds },
        OR: [
          { creatorId: userId },
          { assignees: { some: { userId } } },
          { comments: { some: { authorId: userId } } },
          { attachments: { some: { creatorId: userId } } },
          { timeEntries: { some: { userId } } },
        ],
      },
      select: { projectId: true },
      distinct: ["projectId"],
    });
    const members = await tx.projectMember.findMany({
      where: { userId },
      select: { projectId: true },
    });
    const projects = [...new Set([...touched, ...members].map((entry) => entry.projectId))];

    const files = await tx.attachment.findMany({
      where: { task: { projectId: { in: ownedIds } }, storageKey: { not: null } },
      select: { storageKey: true, coverKey: true },
    });

    // Templates for the team stay for the team, with the admin as owner. A name the admin
    // has already (in any letter case, as the database lowers it) gets a number:
    // "Onboarding (2)". One at a time, so a handed name counts for the next.
    const taskTemplates = await tx.taskTemplate.findMany({
      where: { ownerId: userId, visibility: "TEAM" },
      select: { id: true, name: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    for (const template of taskTemplates) {
      const name = await freeName(template.name, async (candidate) => {
        const [row] = await tx.$queryRaw<{ taken: boolean }[]>`
          SELECT EXISTS (SELECT 1 FROM task_templates
            WHERE owner_id = ${adminId}::uuid AND lower(name) = lower(${candidate})) AS taken`;
        return row?.taken === true;
      });
      await tx.taskTemplate.update({
        where: { id: template.id },
        data: { ownerId: adminId, name },
      });
    }
    const projectTemplates = await tx.projectTemplate.findMany({
      where: { ownerId: userId, visibility: "TEAM" },
      select: { id: true, name: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    for (const template of projectTemplates) {
      const name = await freeName(template.name, async (candidate) => {
        const [row] = await tx.$queryRaw<{ taken: boolean }[]>`
          SELECT EXISTS (SELECT 1 FROM project_templates
            WHERE owner_id = ${adminId}::uuid AND lower(name) = lower(${candidate})) AS taken`;
        return row?.taken === true;
      });
      await tx.projectTemplate.update({
        where: { id: template.id },
        data: { ownerId: adminId, name },
      });
    }

    await this.scrubStoredJson(tx, userId);
    // The audit log: entries of and about the user keep kind and time only.
    await tx.auditEvent.updateMany({
      where: { OR: [{ actorId: userId }, { targetUserId: userId }] },
      data: { ip: null, userAgent: null, details: Prisma.DbNull },
    });
    // A delivery of a webhook names who caused it, without a foreign key.
    await tx.webhookDelivery.updateMany({ where: { actorId: userId }, data: { actorId: null } });

    // The own projects and lists with everything in them. Tasks first: a column cannot go
    // while a task stands in it.
    await tx.task.deleteMany({ where: { projectId: { in: ownedIds } } });
    await tx.project.deleteMany({ where: { id: { in: ownedIds } } });
    // Everything else of the user goes with the row (ON DELETE CASCADE), and what the user
    // made in projects of others keeps an empty reference (ON DELETE SET NULL).
    await tx.user.delete({ where: { id: userId } });
    await tx.auditEvent.create({
      data: auditData({
        kind: "USER_DELETED",
        actorId: adminId,
        client,
        details: {
          projects: ownedIds.length,
          templates: taskTemplates.length + projectTemplates.length,
        },
      }),
    });
    return {
      // The files and the small copies of covers (C15).
      files: files.flatMap((file) =>
        [file.storageKey, file.coverKey].filter((key): key is string => key !== null),
      ),
      projects,
    };
  }

  /**
   * Takes the user's id, and the name next to it, out of the JSON the database keeps: the
   * history of tasks (responsible people, handovers), saved filters, templates and the
   * details of the audit log.
   */
  private async scrubStoredJson(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    const like = `%${userId}%`;
    const events = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM task_events WHERE "before"::text LIKE ${like} OR "after"::text LIKE ${like}`;
    for (const { id } of events) {
      const event = await tx.taskEvent.findUniqueOrThrow({
        where: { id },
        select: { before: true, after: true },
      });
      await tx.taskEvent.update({
        where: { id },
        data: {
          before: json(scrubAccount(event.before, userId)),
          after: json(scrubAccount(event.after, userId)),
        },
      });
    }
    const filters = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM saved_filters WHERE filter::text LIKE ${like}`;
    for (const { id } of filters) {
      const row = await tx.savedFilter.findUniqueOrThrow({
        where: { id },
        select: { filter: true },
      });
      await tx.savedFilter.update({
        where: { id },
        data: { filter: required(scrubAccount(row.filter, userId)) },
      });
    }
    const taskTemplates = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM task_templates WHERE content::text LIKE ${like}`;
    for (const { id } of taskTemplates) {
      const row = await tx.taskTemplate.findUniqueOrThrow({
        where: { id },
        select: { content: true },
      });
      await tx.taskTemplate.update({
        where: { id },
        data: { content: required(scrubAccount(row.content, userId)) },
      });
    }
    const projectTemplates = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM project_templates WHERE content::text LIKE ${like}`;
    for (const { id } of projectTemplates) {
      const row = await tx.projectTemplate.findUniqueOrThrow({
        where: { id },
        select: { content: true },
      });
      await tx.projectTemplate.update({
        where: { id },
        data: { content: required(scrubAccount(row.content, userId)) },
      });
    }
    const audit = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM audit_events WHERE details::text LIKE ${like}`;
    for (const { id } of audit) {
      const row = await tx.auditEvent.findUniqueOrThrow({
        where: { id },
        select: { details: true },
      });
      await tx.auditEvent.update({
        where: { id },
        data: { details: json(scrubAccount(row.details, userId)) },
      });
    }
  }
}

/**
 * A name that is not taken yet: the name itself, else with " (2)", " (3)" and so on, cut so
 * that it keeps to the length of a template name.
 */
export async function freeName(
  name: string,
  isTaken: (candidate: string) => Promise<boolean>,
): Promise<string> {
  let found = name;
  for (let number = 2; await isTaken(found); number++) {
    const suffix = ` (${String(number)})`;
    found = `${name.slice(0, TEMPLATE_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
  }
  return found;
}

/** A JSON value of a column that is never empty. */
function required(value: unknown): Prisma.InputJsonValue {
  return value ?? {};
}

/** A JSON value for Prisma: null as the database's null. */
function json(value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return value ?? Prisma.DbNull;
}
