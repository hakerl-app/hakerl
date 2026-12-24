import type { AuditDetail, AuditEventKind } from "@hakerl/shared";

import type { ClientInfo } from "../common/client-info.js";
import { Prisma } from "../generated/prisma/client.js";

/** One entry of the audit log (I5), before it is written. */
export interface AuditInput {
  readonly kind: AuditEventKind;
  /** Who did it; leave out for the system and commands. */
  readonly actorId?: string | null | undefined;
  /** Whom it was about. */
  readonly targetUserId?: string | null | undefined;
  readonly projectId?: string | null | undefined;
  readonly client?: ClientInfo | undefined;
  /** Field names and values of roles and switches; never titles, texts or secrets. */
  readonly details?: Readonly<Record<string, AuditDetail>> | undefined;
}

/** Who did a change and from where: what a service needs to write its entry. */
export interface AuditBy {
  readonly actorId?: string | null | undefined;
  readonly client?: ClientInfo | undefined;
}

type Db = Pick<Prisma.TransactionClient, "auditEvent">;

/** The row of an entry, for a `$transaction([...])` of the change it belongs to. */
export function auditData(entry: AuditInput): Prisma.AuditEventUncheckedCreateInput {
  return {
    kind: entry.kind,
    actorId: entry.actorId ?? null,
    targetUserId: entry.targetUserId ?? null,
    projectId: entry.projectId ?? null,
    ip: entry.client?.ip?.slice(0, 64) ?? null,
    userAgent: entry.client?.userAgent?.slice(0, 300) ?? null,
    details: entry.details && Object.keys(entry.details).length > 0 ? entry.details : Prisma.DbNull,
  };
}

/**
 * Writes an entry of the audit log (I5) in the transaction of the change it records, so that
 * either both are kept or neither. A failed sign-in has no change to go with: it is written on
 * its own, before the refusal goes back.
 */
export async function recordAudit(db: Db, entry: AuditInput): Promise<void> {
  await db.auditEvent.create({ data: auditData(entry) });
}
