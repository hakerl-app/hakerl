import {
  type UpdateWebhookSettingsRequest,
  updateWebhookSettingsSchema,
  type WebhookSettingsInfo,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";
import { z } from "zod";

import { type AuditBy, recordAudit } from "../audit/audit-entry.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";

/** The key in system_settings. */
const WEBHOOKS_KEY = "webhooks";
const stored = z.object({ enabled: z.boolean(), internalHosts: z.array(z.string()) });
const OFF: WebhookSettingsInfo = { enabled: false, internalHosts: [] };

/**
 * Einstellungen → System, "Webhooks" (F5): whether webhooks are allowed at all (off at first),
 * and the hosts in the own network they may reach anyway, such as an n8n in the intranet.
 */
@Injectable()
export class WebhookSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async get(
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<WebhookSettingsInfo> {
    const row = await db.systemSetting.findUnique({ where: { key: WEBHOOKS_KEY } });
    return (row && stored.safeParse(row.value).data) ?? OFF;
  }

  async set(changes: UpdateWebhookSettingsRequest, by: AuditBy): Promise<WebhookSettingsInfo> {
    const value = updateWebhookSettingsSchema.parse(changes);
    return this.prisma.$transaction(async (tx) => {
      const before = await this.get(tx);
      await tx.systemSetting.upsert({
        where: { key: WEBHOOKS_KEY },
        create: { key: WEBHOOKS_KEY, value },
        update: { value },
      });
      await recordAudit(tx, {
        kind: "WEBHOOK_SETTINGS",
        actorId: by.actorId,
        client: by.client,
        details: {
          enabled: value.enabled,
          hostsChanged:
            JSON.stringify(before.internalHosts) !== JSON.stringify(value.internalHosts),
          hosts: value.internalHosts.length,
        },
      });
      return value;
    });
  }
}
