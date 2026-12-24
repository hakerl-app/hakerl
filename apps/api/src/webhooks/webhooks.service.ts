import {
  type CreatedWebhook,
  type createWebhookSchema,
  type CreateWebhookRequest,
  type UpdateWebhookRequest,
  WEBHOOK_TESTS_PER_MINUTE,
  type WebhookDeliveryInfo,
  type WebhookEvent,
  type WebhookInfo,
  WEBHOOKS_PER_USER,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";
import type { z } from "zod";

import { recordAudit } from "../audit/audit-entry.js";
import { verifyPassword } from "../auth/password.js";
import { newSessionToken } from "../auth/session-cookie.js";
import { TwoFactorService } from "../auth/two-factor.service.js";
import { SendFailure } from "../channels/senders.js";
import { ApiError } from "../common/api-error.js";
import type { ClientInfo } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import type { User, Webhook, WebhookDelivery } from "../generated/prisma/client.js";
import { ProjectsService } from "../projects/projects.service.js";
import { QueueService } from "../queue/queue.service.js";
import { WEBHOOK_DELIVERIES_JOB } from "./webhook-events.js";
import { WebhookSecrets } from "./webhook-secrets.js";
import { checkTarget } from "./webhook-sender.js";
import { WebhookSettingsService } from "./webhook-settings.service.js";

/** Deliveries a webhook shows its owner. */
const DELIVERIES_SHOWN = 20;

function toInfo(webhook: Webhook): WebhookInfo {
  return {
    id: webhook.id,
    host: webhook.host,
    hint: webhook.hint,
    projectId: webhook.projectId,
    events: webhook.events as WebhookEvent[],
    active: webhook.active,
    failures: webhook.failures,
    disabledAt: webhook.disabledAt?.toISOString() ?? null,
    lastSuccessAt: webhook.lastSuccessAt?.toISOString() ?? null,
    lastError: webhook.lastError,
    createdAt: webhook.createdAt.toISOString(),
  };
}

function toDelivery(delivery: WebhookDelivery): WebhookDeliveryInfo {
  return {
    id: delivery.id,
    event: delivery.event as WebhookDeliveryInfo["event"],
    state: delivery.state,
    attempts: delivery.attempts,
    createdAt: delivery.createdAt.toISOString(),
    sentAt: delivery.sentAt?.toISOString() ?? null,
    lastError: delivery.lastError,
  };
}

/**
 * The own webhooks (F5, spec 4.15): make, list, switch, delete, test. Only while the
 * admin allows webhooks. Making one asks for the password again, and for the code of a second
 * factor where there is one, as for an access token.
 */
@Injectable()
export class WebhooksService {
  /** Tests per user in the running minute: [start of the minute, count]. */
  private readonly tests = new Map<string, [number, number]>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly settings: WebhookSettingsService,
    private readonly secrets: WebhookSecrets,
    private readonly twoFactor: TwoFactorService,
    private readonly queue: QueueService,
  ) {}

  /** Whether webhooks are allowed, for the menu of the settings. */
  async enabled(): Promise<boolean> {
    return (await this.settings.get()).enabled;
  }

  private async requireEnabled(): Promise<readonly string[]> {
    const settings = await this.settings.get();
    if (!settings.enabled) throw new ApiError(409, "WEBHOOKS_OFF", "Webhooks are switched off");
    return settings.internalHosts;
  }

  async list(userId: string): Promise<WebhookInfo[]> {
    await this.requireEnabled();
    const hooks = await this.prisma.webhook.findMany({
      where: { ownerId: userId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return hooks.map(toInfo);
  }

  async create(
    user: User,
    sessionId: string,
    input: z.output<typeof createWebhookSchema> | CreateWebhookRequest,
    client: ClientInfo,
  ): Promise<CreatedWebhook> {
    const internalHosts = await this.requireEnabled();
    let url: URL;
    try {
      ({ url } = checkTarget(input.url, internalHosts));
    } catch (error) {
      const reason = error instanceof SendFailure ? error.reason : "address invalid";
      throw new ApiError(400, "WEBHOOK_ADDRESS_REFUSED", "This address is not allowed", {
        reason,
      });
    }
    if (input.projectId !== null) {
      // Only a project the user may read; anything else is not found.
      await this.projects.requireRole(user.id, input.projectId, "READ");
    }
    if (!(await verifyPassword(user.passwordHash, input.password))) {
      throw new ApiError(400, "WRONG_PASSWORD", "The current password is wrong");
    }
    if (user.totpEnabledAt !== null) {
      if (!input.code || !(await this.twoFactor.verify(user.id, input.code))) {
        throw new ApiError(400, "INVALID_CODE", "The code is wrong");
      }
    }
    const secret = `whsec_${newSessionToken()}`;
    const href = url.href;
    const sealedUrl = this.secrets.seal(href);
    const sealedSecret = this.secrets.seal(secret);
    const events = [...new Set(input.events)];
    const webhook = await this.prisma.$transaction(async (tx) => {
      // As for tokens: the account is read again under its lock, so that a webhook is not
      // made beside a block or a new password that committed meanwhile.
      const [row] = await tx.$queryRaw<{ password_hash: string; disabled_at: Date | null }[]>`
        SELECT password_hash, disabled_at FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
      const session = await tx.session.count({ where: { id: sessionId, userId: user.id } });
      if (row?.disabled_at !== null || session === 0) {
        throw new ApiError(401, "UNAUTHENTICATED", "Sign-in required");
      }
      if (row.password_hash !== user.passwordHash) {
        throw new ApiError(400, "WRONG_PASSWORD", "The current password is wrong");
      }
      if ((await tx.webhook.count({ where: { ownerId: user.id } })) >= WEBHOOKS_PER_USER) {
        throw new ApiError(400, "TOO_MANY_WEBHOOKS", "Too many webhooks");
      }
      const made = await tx.webhook.create({
        data: {
          ownerId: user.id,
          projectId: input.projectId,
          urlSealed: sealedUrl,
          host: url.hostname.slice(0, 253),
          hint: href.slice(-4),
          secretSealed: sealedSecret,
          events,
        },
      });
      await recordAudit(tx, {
        kind: "WEBHOOK_CREATED",
        actorId: user.id,
        targetUserId: user.id,
        projectId: input.projectId,
        client,
        // No part of the address: the audit log names no webhook address (spec 4.16).
        details: { webhookId: made.id, events },
      });
      return made;
    });
    return { secret, webhook: toInfo(webhook) };
  }

  private async own(userId: string, id: string): Promise<Webhook> {
    const webhook = await this.prisma.webhook.findFirst({ where: { id, ownerId: userId } });
    if (!webhook) throw new ApiError(404, "NOT_FOUND", "Webhook not found");
    return webhook;
  }

  async update(
    userId: string,
    id: string,
    changes: UpdateWebhookRequest,
    client: ClientInfo,
  ): Promise<WebhookInfo> {
    await this.requireEnabled();
    const before = await this.own(userId, id);
    const events = changes.events ? [...new Set(changes.events)] : undefined;
    const switchedOn = changes.active === true;
    const webhook = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.webhook.update({
        where: { id: before.id },
        data: {
          ...(changes.active === undefined ? {} : { active: changes.active }),
          ...(events ? { events } : {}),
          // Switched on again by its owner: a fresh start after it switched itself off.
          ...(switchedOn ? { disabledAt: null, failures: 0 } : {}),
        },
      });
      await recordAudit(tx, {
        kind: "WEBHOOK_CHANGED",
        actorId: userId,
        targetUserId: userId,
        projectId: before.projectId,
        client,
        details: {
          webhookId: before.id,
          ...(changes.active === undefined ? {} : { active: changes.active }),
          ...(events ? { events } : {}),
        },
      });
      return updated;
    });
    return toInfo(webhook);
  }

  /** Deleting works also while webhooks are off: what is gone sends nothing anyway. */
  async remove(userId: string, id: string, client: ClientInfo): Promise<void> {
    const webhook = await this.own(userId, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.webhook.delete({ where: { id: webhook.id } });
      await recordAudit(tx, {
        kind: "WEBHOOK_DELETED",
        actorId: userId,
        targetUserId: userId,
        projectId: webhook.projectId,
        client,
        details: { webhookId: webhook.id },
      });
    });
  }

  async deliveries(userId: string, id: string): Promise<WebhookDeliveryInfo[]> {
    await this.requireEnabled();
    const webhook = await this.own(userId, id);
    const rows = await this.prisma.webhookDelivery.findMany({
      where: { webhookId: webhook.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: DELIVERIES_SHOWN,
    });
    return rows.map(toDelivery);
  }

  /** Sends a "ping" right away, at most five a minute per user. */
  async test(userId: string, id: string, now = new Date()): Promise<WebhookDeliveryInfo> {
    await this.requireEnabled();
    const webhook = await this.own(userId, id);
    const minute = now.getTime() - (now.getTime() % 60_000);
    const [start, count] = this.tests.get(userId) ?? [minute, 0];
    const next: [number, number] = start === minute ? [start, count + 1] : [minute, 1];
    if (next[1] > WEBHOOK_TESTS_PER_MINUTE) {
      throw new ApiError(429, "WEBHOOK_TEST_RATE_LIMITED", "Too many tests");
    }
    this.tests.set(userId, next);
    const delivery = await this.prisma.webhookDelivery.create({
      data: {
        webhookId: webhook.id,
        event: "ping",
        projectId: webhook.projectId,
        actorId: userId,
        occurredAt: now,
        nextAt: now,
      },
    });
    this.queue.nudge(WEBHOOK_DELIVERIES_JOB);
    return toDelivery(delivery);
  }
}
