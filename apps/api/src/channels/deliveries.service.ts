import { languageOf } from "@hakerl/shared";
import { Injectable, Logger } from "@nestjs/common";

import { liveSessionWhere } from "../auth/session-cookie.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { notificationVisibleWhere } from "../notifications/notification-visibility.js";
import { SystemSettingsService } from "../system/system-settings.service.js";
import { linkOf, mailFor } from "./mail-content.js";
import {
  ChannelNotSetUpError,
  Mailer,
  NothingToSendTo,
  PushSender,
  SendFailure,
} from "./senders.js";
import { sentenceOf } from "./texts.js";

/** Deliveries taken in one go. */
export const PORTION_SIZE = 50;
/** A run stops taking new portions after this long; the next run goes on. */
const RUN_LIMIT_MS = 45_000;
/**
 * How long a taken delivery is held for its run. Should the server die in the middle, the
 * delivery is free again after this and goes out with the next attempt.
 */
const LEASE_MS = 5 * 60_000;
/** Attempts before a delivery is given up. */
export const MAX_ATTEMPTS = 5;
/** Minutes to wait after the first, second, third and fourth failed attempt. */
export const RETRY_MINUTES = [1, 5, 30, 120] as const;

/** What one run did. */
export interface DeliveryRun {
  readonly sent: number;
  readonly skipped: number;
  readonly retried: number;
  readonly failed: number;
}

export const withNotification = {
  notification: {
    include: {
      user: { select: { id: true, email: true, disabledAt: true, role: true, language: true } },
      actor: { select: { name: true } },
    },
  },
} satisfies Prisma.NotificationDeliveryInclude;
export type Delivery = Prisma.NotificationDeliveryGetPayload<{
  include: typeof withNotification;
}>;

/** A notification of a delivery, as the mail shows it. */
export function mailItemOf({ notification }: Delivery) {
  return {
    id: notification.id,
    type: notification.type,
    title: notification.title,
    actorName: notification.actor?.name ?? null,
    taskId: notification.taskId,
    projectId: notification.projectId,
  };
}

/** Why a notification must not go out now, or null when it may (D4, D5, SPEC 4.1). */
export async function reasonNotToSend(
  prisma: PrismaService,
  delivery: Delivery,
): Promise<string | null> {
  const { notification } = delivery;
  if (notification.user.disabledAt !== null) return "account locked";
  if (notification.readAt !== null) return "read already";
  const visible = await prisma.notification.count({
    where: {
      id: notification.id,
      ...notificationVisibleWhere(notification.userId, notification.user.role),
    },
  });
  return visible === 0 ? "not visible" : null;
}

/** A short reason for the log and `last_error`: never content, an address or a secret. */
export function reasonOf(error: unknown): string {
  const reason = error instanceof SendFailure ? error.reason : (error as Error | null)?.name;
  return (reason ?? "Error").slice(0, 200);
}

/**
 * Sends the notifications that wait for a channel beside the app (D4, D5). Safe to run twice
 * at the same time and after a crash: a delivery is taken with FOR UPDATE SKIP LOCKED and held
 * for its run, and its state says what is done. Right before sending, each notification is
 * checked again; what the bell would hide now does not go out: no access any more, task in the
 * trash, account locked, or read already. A failure is tried again after 1, 5, 30 and 120
 * minutes, then given up. The failure of one delivery never holds up the others.
 */
@Injectable()
export class DeliveriesService {
  private readonly logger = new Logger("Deliveries");

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: Mailer,
    private readonly push: PushSender,
    private readonly system: SystemSettingsService,
  ) {}

  /** Sends everything that waits, up to the time limit of a run. */
  async run(now: Date = new Date()): Promise<DeliveryRun> {
    const totals = { sent: 0, skipped: 0, retried: 0, failed: 0 };
    const started = Date.now();
    // What waited for the daily mail of somebody who chose "Sofort" meanwhile goes now; a
    // notification stored while the switch was saved can have missed that switch.
    await this.prisma.notificationDelivery.updateMany({
      where: { state: "DIGEST", notification: { user: { emailMode: "INSTANT" } } },
      data: { state: "PENDING", nextAttemptAt: now },
    });
    while (Date.now() - started < RUN_LIMIT_MS) {
      const { ids, held } = await this.claim(now);
      if (ids.length === 0) break;
      const deliveries = await this.prisma.notificationDelivery.findMany({
        where: { id: { in: ids } },
        include: withNotification,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      for (const group of groupsOf(deliveries)) {
        try {
          const outcome = await this.handle(group, now, held);
          for (const key of Object.keys(outcome) as (keyof DeliveryRun)[]) {
            totals[key] += outcome[key];
          }
        } catch (error) {
          // The database failed while writing a result: these stay held and come again once
          // their hold ends. The others go on.
          this.logger.error(`Deliveries could not be settled: ${reasonOf(error)}`);
        }
      }
    }
    return totals;
  }

  /**
   * Takes the next portion that is due and holds it for this run; counts the attempt. The
   * moment until which it is held is also the mark that it is this run's.
   */
  private async claim(now: Date): Promise<{ ids: string[]; held: Date }> {
    const held = new Date(now.getTime() + LEASE_MS);
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE notification_deliveries
      SET attempts = attempts + 1, next_attempt_at = ${held}
      WHERE id IN (
        SELECT id FROM notification_deliveries
        WHERE state = 'PENDING' AND next_attempt_at <= ${now}
        ORDER BY next_attempt_at, id
        LIMIT ${PORTION_SIZE}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id`;
    return { ids: rows.map((row) => row.id), held };
  }

  /**
   * Holds the deliveries of one message anew right before it goes, as long as they are still
   * this run's: a run that took longer than its hold must not send what another run took
   * over meanwhile. @returns the deliveries that are still this run's, and their new mark
   */
  private async renew(
    group: readonly Delivery[],
    held: Date,
  ): Promise<{ mine: Delivery[]; held: Date }> {
    const next = new Date(Math.max(held.getTime() + 1, Date.now() + LEASE_MS));
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE notification_deliveries
      SET next_attempt_at = ${next}
      WHERE id IN (${Prisma.join(group.map((delivery) => Prisma.sql`${delivery.id}::uuid`))})
        AND state = 'PENDING' AND next_attempt_at = ${held}
      RETURNING id`;
    const kept = new Set(rows.map((row) => row.id));
    return { mine: group.filter((delivery) => kept.has(delivery.id)), held: next };
  }

  /** One message: the e-mail with all notifications of one user, or one push message. */
  private async handle(
    claimed: readonly Delivery[],
    now: Date,
    claimedHeld: Date,
  ): Promise<DeliveryRun> {
    const outcome = { sent: 0, skipped: 0, retried: 0, failed: 0 };
    const { mine: group, held } = await this.renew(claimed, claimedHeld);
    if (group.length === 0) return outcome;
    const settle = (delivery: Delivery, data: Prisma.NotificationDeliveryUpdateManyMutationInput) =>
      this.settle(delivery, data, held);
    const pending = [...group];
    try {
      for (const delivery of group) {
        const reason = await this.reasonToSkip(delivery);
        if (reason === null) continue;
        await settle(delivery, { state: "SKIPPED", lastError: reason });
        pending.splice(pending.indexOf(delivery), 1);
        outcome.skipped += 1;
      }
      if (pending.length === 0) return outcome;
      await this.send(pending);
      for (const delivery of pending) {
        await settle(delivery, { state: "SENT", sentAt: now, lastError: null });
      }
      outcome.sent += pending.length;
    } catch (error) {
      for (const delivery of pending) {
        if (error instanceof ChannelNotSetUpError || error instanceof NothingToSendTo) {
          // It would fail the same way every time: left out, not tried again.
          await settle(delivery, {
            state: "SKIPPED",
            lastError: error instanceof NothingToSendTo ? error.reason : "not set up",
          });
          outcome.skipped += 1;
        } else if (delivery.attempts >= MAX_ATTEMPTS) {
          await settle(delivery, { state: "FAILED", lastError: reasonOf(error) });
          this.logger.warn(
            `Delivery ${delivery.id} by ${delivery.channel} failed for good after ` +
              `${String(delivery.attempts)} attempts: ${reasonOf(error)}`,
          );
          outcome.failed += 1;
        } else {
          const minutes = RETRY_MINUTES[delivery.attempts - 1] ?? RETRY_MINUTES.at(-1) ?? 120;
          await settle(delivery, {
            nextAttemptAt: new Date(now.getTime() + minutes * 60_000),
            lastError: reasonOf(error),
          });
          outcome.retried += 1;
        }
      }
    }
    return outcome;
  }

  /** Why the notification must not go out now, or null when it may. */
  private reasonToSkip(delivery: Delivery): Promise<string | null> {
    return reasonNotToSend(this.prisma, delivery);
  }

  private async send(deliveries: readonly Delivery[]): Promise<void> {
    const first = deliveries[0];
    if (!first) return;
    if (first.channel === "PUSH") {
      await this.sendPush(first);
      return;
    }
    // An e-mail. The links need the address of the app; without it the channel is not set up.
    const publicUrl = await this.system.publicUrl();
    if (publicUrl === null) throw new ChannelNotSetUpError("EMAIL");
    await this.mailer.send(
      mailFor(
        first.notification.user.email,
        deliveries.map(mailItemOf),
        publicUrl,
        languageOf(first.notification.user.language),
      ),
    );
  }

  /**
   * One push message to every device of the user. A device its push service has forgotten is
   * removed. Sent when one device took it; tried again when none did and one failed.
   */
  private async sendPush(delivery: Delivery): Promise<void> {
    // Only the devices of sessions that can still be used: a session that ran out takes its
    // devices along, even before the hourly cleanup removes it.
    const devices = await this.prisma.pushSubscription.findMany({
      where: { userId: delivery.notification.userId, session: liveSessionWhere() },
      select: { id: true, endpoint: true, p256dh: true, auth: true },
    });
    if (devices.length === 0) throw new NothingToSendTo("no device");
    const item = mailItemOf(delivery);
    const message = {
      title: "Hakerl",
      body: sentenceOf(item, languageOf(delivery.notification.user.language)),
      // The device opens the path on the origin it signed up from.
      url: linkOf("", item),
      notificationId: item.id,
      tag: item.taskId ?? item.id,
    };
    let reached = 0;
    let failure: Error | null = null;
    for (const device of devices) {
      try {
        const outcome = await this.push.send(
          { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
          message,
        );
        if (outcome === "gone") {
          await this.prisma.pushSubscription.deleteMany({ where: { id: device.id } });
          continue;
        }
        reached += 1;
        await this.prisma.pushSubscription.updateMany({
          where: { id: device.id },
          data: { lastSuccessAt: new Date() },
        });
      } catch (error) {
        if (error instanceof ChannelNotSetUpError) throw error;
        failure ??= error instanceof Error ? error : new SendFailure("send failed");
      }
    }
    if (reached > 0) return;
    if (failure !== null) throw failure;
    throw new NothingToSendTo("no device");
  }

  /**
   * Writes the result, unless the delivery is no longer waiting or no longer this run's
   * (then it is left as it is).
   */
  private async settle(
    delivery: Delivery,
    data: Prisma.NotificationDeliveryUpdateManyMutationInput,
    held: Date,
  ): Promise<void> {
    await this.prisma.notificationDelivery.updateMany({
      where: { id: delivery.id, state: "PENDING", nextAttemptAt: held },
      data,
    });
  }
}

/** The e-mails of one user go together; every push message goes on its own. */
function groupsOf(deliveries: readonly Delivery[]): Delivery[][] {
  const mails = new Map<string, Delivery[]>();
  const groups: Delivery[][] = [];
  for (const delivery of deliveries) {
    if (delivery.channel !== "EMAIL") {
      groups.push([delivery]);
      continue;
    }
    const userId = delivery.notification.userId;
    const mail = mails.get(userId);
    if (mail) {
      mail.push(delivery);
    } else {
      const fresh = [delivery];
      mails.set(userId, fresh);
      groups.push(fresh);
    }
  }
  return groups;
}
