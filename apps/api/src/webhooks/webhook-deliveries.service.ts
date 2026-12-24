import { createHmac } from "node:crypto";

import {
  WEBHOOK_FAILURES_TO_DISABLE,
  WEBHOOK_RETRY_MINUTES,
  type WebhookPayload,
} from "@hakerl/shared";
import { Injectable, Logger } from "@nestjs/common";

import { auditData } from "../audit/audit-entry.js";
import { SendFailure } from "../channels/senders.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Webhook, WebhookDelivery } from "../generated/prisma/client.js";
import { taskVisibleWhere } from "../projects/project-access.js";
import { ProjectsService } from "../projects/projects.service.js";
import { WebhookSecrets } from "./webhook-secrets.js";
import { WebhookSender } from "./webhook-sender.js";
import { WebhookSettingsService } from "./webhook-settings.service.js";

/** A run sends for at most so long; what is left waits for the next one. */
const RUN_LIMIT_MS = 45_000;
/** Deliveries taken at once. */
const PORTION_SIZE = 20;
/** A taken delivery is held for so long; after a crash it comes again then. */
const LEASE_MS = 5 * 60_000;
/** Tries of one delivery: the first and one after each wait. */
const MAX_ATTEMPTS = WEBHOOK_RETRY_MINUTES.length + 1;
/** Deliveries older than this go. */
const KEEP_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface WebhookRun {
  sent: number;
  dropped: number;
  retried: number;
  failed: number;
}

/** A short reason for `last_error`: never content, an address or a secret. */
function reasonOf(error: unknown): string {
  const reason = error instanceof SendFailure ? error.reason : (error as Error | null)?.name;
  return (reason ?? "Error").slice(0, 200);
}

/** `sha256=` and the HMAC-SHA256 of "<timestamp>.<body>" with the secret of the webhook. */
export function signatureOf(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

/**
 * Sends the events of webhooks (F5, spec 4.15). Safe to run twice at the same time and
 * after a crash: a delivery is taken with FOR UPDATE SKIP LOCKED and held for its run. Right
 * before sending, each event is checked again: it is dropped when webhooks are off, the
 * webhook is off, its owner is blocked, or the owner does not see the task (or project) now.
 * A failure is tried again after 1, 5, 30 and 120 minutes; after 20 failures in a row the
 * webhook switches itself off.
 */
@Injectable()
export class WebhookDeliveriesService {
  private readonly logger = new Logger("Webhooks");

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly settings: WebhookSettingsService,
    private readonly secrets: WebhookSecrets,
    private readonly sender: WebhookSender,
    private readonly live: LiveEventsService,
  ) {}

  /** @param limitMs the time a run may take; tests give a shorter one */
  async run(now: Date = new Date(), limitMs = RUN_LIMIT_MS): Promise<WebhookRun> {
    const totals: WebhookRun = { sent: 0, dropped: 0, retried: 0, failed: 0 };
    const started = Date.now();
    while (Date.now() - started < limitMs) {
      const ids = await this.claim(now);
      if (ids.length === 0) break;
      const deliveries = await this.prisma.webhookDelivery.findMany({
        where: { id: { in: ids } },
        include: { webhook: { include: { owner: true } } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      const settings = await this.settings.get();
      for (const [index, delivery] of deliveries.entries()) {
        if (Date.now() - started >= limitMs) {
          // The run's time is up: what was taken and not tried is due again at once, without
          // counting as a try. One slow receiver holds up a run no longer than its limit.
          await this.prisma.webhookDelivery.updateMany({
            where: {
              id: { in: deliveries.slice(index).map((entry) => entry.id) },
              state: "PENDING",
            },
            data: { nextAt: now, attempts: { decrement: 1 } },
          });
          return totals;
        }
        // The clock of this delivery: the run's start, moved on by the time that passed.
        const at = new Date(now.getTime() + (Date.now() - started));
        try {
          totals[await this.handle(delivery, settings.enabled, settings.internalHosts, at)] += 1;
        } catch (error) {
          // The database failed while writing a result: this one stays held and comes again.
          this.logger.error(`A webhook delivery could not be settled: ${reasonOf(error)}`);
        }
      }
    }
    return totals;
  }

  /** Deletes deliveries older than 30 days. @returns how many */
  async purge(now: Date = new Date()): Promise<number> {
    const { count } = await this.prisma.webhookDelivery.deleteMany({
      where: { createdAt: { lt: new Date(now.getTime() - KEEP_DAYS * DAY_MS) } },
    });
    return count;
  }

  private async claim(now: Date): Promise<string[]> {
    const held = new Date(now.getTime() + LEASE_MS);
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE webhook_deliveries
      SET attempts = attempts + 1, next_at = ${held}
      WHERE id IN (
        SELECT id FROM webhook_deliveries
        WHERE state = 'PENDING' AND next_at <= ${now}
        ORDER BY next_at, id
        LIMIT ${PORTION_SIZE}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id`;
    return rows.map((row) => row.id);
  }

  /** Whether the owner sees what the event is about, now. */
  private async stillVisible(delivery: WebhookDelivery, ownerId: string): Promise<boolean> {
    if (delivery.event === "ping") return true;
    const project = this.projects.accessibleWhere(ownerId);
    if (delivery.taskId) {
      // The task, seen through its own project or a further one (A17), and the project the
      // delivery names: an event never names a project its owner does not see.
      const [task, named] = await Promise.all([
        this.prisma.task.count({ where: { id: delivery.taskId, ...taskVisibleWhere(ownerId) } }),
        delivery.projectId
          ? this.prisma.project.count({ where: { AND: [{ id: delivery.projectId }, project] } })
          : Promise.resolve(1),
      ]);
      return task > 0 && named > 0;
    }
    if (delivery.projectId) {
      return (
        (await this.prisma.project.count({
          where: { AND: [{ id: delivery.projectId }, project] },
        })) > 0
      );
    }
    return false;
  }

  private async handle(
    delivery: WebhookDelivery & { webhook: Webhook & { owner: { disabledAt: Date | null } } },
    enabled: boolean,
    internalHosts: readonly string[],
    now: Date,
  ): Promise<keyof WebhookRun> {
    const { webhook } = delivery;
    // The state of now: the webhook may have switched itself off earlier in this run, and
    // the delivery may have been left out with it.
    const fresh = await this.prisma.webhookDelivery.findUnique({
      where: { id: delivery.id },
      select: { state: true, webhook: { select: { active: true, disabledAt: true } } },
    });
    if (fresh?.state !== "PENDING") return "dropped";
    // Switched off by the admin: nothing goes out, a test neither.
    const usable =
      enabled &&
      fresh.webhook.active &&
      fresh.webhook.disabledAt === null &&
      webhook.owner.disabledAt === null &&
      (await this.stillVisible(delivery, webhook.ownerId));
    const url = usable ? this.secrets.open(webhook.urlSealed) : null;
    const secret = usable ? this.secrets.open(webhook.secretSealed) : null;
    if (!usable || url === null || secret === null) {
      await this.prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          state: "DROPPED",
          lastError: usable ? "secret unreadable" : null,
        },
      });
      return "dropped";
    }
    const payload: WebhookPayload = {
      id: delivery.id,
      event: delivery.event as WebhookPayload["event"],
      occurredAt: delivery.occurredAt.toISOString(),
      taskId: delivery.taskId,
      projectId: delivery.projectId,
      actorId: delivery.actorId,
    };
    const body = JSON.stringify(payload);
    const timestamp = String(Math.floor(now.getTime() / 1000));
    try {
      await this.sender.post(
        {
          url,
          body,
          headers: {
            "x-hakerl-event": delivery.event,
            "x-hakerl-delivery": delivery.id,
            "x-hakerl-timestamp": timestamp,
            "x-hakerl-signature": signatureOf(secret, timestamp, body),
          },
        },
        internalHosts,
      );
    } catch (error) {
      return this.failed(delivery, error, now);
    }
    await this.prisma.$transaction([
      this.prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: { state: "SENT", sentAt: now, lastError: null },
      }),
      this.prisma.webhook.update({
        where: { id: webhook.id },
        data: { failures: 0, lastSuccessAt: now, lastError: null },
      }),
    ]);
    return "sent";
  }

  private async failed(
    delivery: WebhookDelivery & { webhook: Webhook },
    error: unknown,
    now: Date,
  ): Promise<keyof WebhookRun> {
    const reason = reasonOf(error);
    const final = error instanceof SendFailure && error.final;
    const wait = WEBHOOK_RETRY_MINUTES[delivery.attempts - 1] ?? 0;
    const done = await this.prisma.$transaction(async (tx) => {
      // A test is the owner asking; it does not count against the webhook.
      let switchedOff: string | null = null;
      if (delivery.event !== "ping") {
        const webhook = await tx.webhook.update({
          where: { id: delivery.webhookId },
          data: { failures: { increment: 1 }, lastError: reason },
        });
        if (webhook.failures >= WEBHOOK_FAILURES_TO_DISABLE && webhook.disabledAt === null) {
          switchedOff = webhook.ownerId;
          await tx.webhook.update({ where: { id: webhook.id }, data: { disabledAt: now } });
          // What waits for it goes as well: the owner switches it on again after a look.
          await tx.webhookDelivery.updateMany({
            where: { webhookId: webhook.id, state: "PENDING", id: { not: delivery.id } },
            data: { state: "DROPPED" },
          });
          await tx.auditEvent.create({
            data: auditData({
              kind: "WEBHOOK_DISABLED",
              targetUserId: webhook.ownerId,
              details: { webhookId: webhook.id, failures: webhook.failures, reason },
            }),
          });
        }
      }
      const givenUp = final || switchedOff !== null || delivery.attempts >= MAX_ATTEMPTS;
      await tx.webhookDelivery.update({
        where: { id: delivery.id },
        data: givenUp
          ? { state: "FAILED", lastError: reason }
          : { lastError: reason, nextAt: new Date(now.getTime() + wait * 60_000) },
      });
      return { givenUp, switchedOff };
    });
    // The owner's settings show the webhook as switched off at once (D6).
    if (done.switchedOff) this.live.me(done.switchedOff);
    return done.givenUp ? "failed" : "retried";
  }
}
