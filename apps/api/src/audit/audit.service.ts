import {
  AUDIT_PAGE,
  AUDIT_RETENTION_DAYS,
  type AuditDetail,
  type AuditEntry,
  type AuditPage,
  type AuditQuery,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { ProjectsService } from "../projects/projects.service.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const person = { select: { id: true, name: true } } as const;

/**
 * Reads the audit log (I5) for admins, newest first, a page at a time. A project is named
 * only when the reader may read it (spec 4.1): an admin is no reader of private
 * projects of others.
 */
@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
  ) {}

  async list(readerId: string, query: AuditQuery): Promise<AuditPage> {
    if (query.before !== undefined) {
      const known = await this.prisma.auditEvent.findUnique({
        where: { id: query.before },
        select: { id: true },
      });
      if (!known) throw new ApiError(400, "INVALID_INPUT", "Not the id of an entry");
    }
    const where: Prisma.AuditEventWhereInput = {
      ...(query.kind === undefined ? {} : { kind: query.kind }),
      ...(query.userId === undefined
        ? {}
        : { OR: [{ actorId: query.userId }, { targetUserId: query.userId }] }),
    };
    const rows = await this.prisma.auditEvent.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(query.before === undefined ? {} : { cursor: { id: query.before }, skip: 1 }),
      take: AUDIT_PAGE + 1,
      include: { actor: person, target: person },
    });
    const page = rows.slice(0, AUDIT_PAGE);
    const projectIds = [
      ...new Set(page.flatMap((row) => (row.projectId === null ? [] : [row.projectId]))),
    ];
    const readable =
      projectIds.length === 0
        ? []
        : await this.prisma.project.findMany({
            where: { id: { in: projectIds }, ...this.projects.accessibleWhere(readerId) },
            select: { id: true, name: true },
          });
    const names = new Map(readable.map((project) => [project.id, project.name]));
    const entries: AuditEntry[] = page.map((row) => ({
      id: row.id,
      at: row.createdAt.toISOString(),
      kind: row.kind,
      actor: row.actor,
      target: row.target,
      project:
        row.projectId === null
          ? null
          : { id: row.projectId, name: names.get(row.projectId) ?? null },
      ip: row.ip,
      userAgent: row.userAgent,
      details: (row.details ?? {}) as Record<string, AuditDetail>,
    }));
    return {
      entries,
      next: rows.length > AUDIT_PAGE ? (page.at(-1)?.id ?? null) : null,
    };
  }

  /** Removes entries older than the retention (365 days). */
  async purgeExpired(now = new Date()): Promise<number> {
    const { count } = await this.prisma.auditEvent.deleteMany({
      where: { createdAt: { lt: new Date(now.getTime() - AUDIT_RETENTION_DAYS * DAY_MS) } },
    });
    return count;
  }
}
