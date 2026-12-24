import { dateInZone, languageOf, timeInZone } from "@hakerl/shared";
import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { PrismaService } from "../database/prisma.service.js";
import { DueNotices } from "../notifications/due-notices.js";
import { QueueService } from "../queue/queue.service.js";
import { SystemSettingsService } from "../system/system-settings.service.js";
import {
  type Delivery,
  mailItemOf,
  reasonNotToSend,
  reasonOf,
  withNotification,
} from "./deliveries.service.js";
import { mailFor } from "./mail-content.js";
import { ChannelNotSetUpError, Mailer } from "./senders.js";

/** Name of the queue that sends the daily mails. */
export const EMAIL_DIGEST_JOB = "email-digest";
/** The hour of the day, on a user's own clocks, from which the daily mail goes out. */
const DIGEST_HOUR = 7;

const day = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (value: string) => new Date(`${value}T00:00:00.000Z`);

/**
 * The daily mail (D4, "täglich um 7 Uhr"): for everybody who chose it, all notifications of a
 * day that wait for it, in one mail at 07:00 on their own clocks. The job runs every hour,
 * like the check for due tasks, and runs that check first: what is due today is in the mail
 * of the same morning. Every user is served once per calendar day; with several servers the
 * row of the user decides who sends. What was read meanwhile, or is out of sight, is left
 * out; with nothing left, no mail goes. A mail that fails is tried again the next hour.
 */
@Injectable()
export class DigestService implements OnModuleInit {
  private readonly logger = new Logger("EmailDigest");

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: Mailer,
    private readonly system: SystemSettingsService,
    private readonly dueNotices: DueNotices,
    private readonly queue: QueueService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: EMAIL_DIGEST_JOB,
      cron: "0 * * * *",
      expireInSeconds: 900,
      run: async () => {
        const sent = await this.run();
        if (sent > 0) this.logger.log(`Sent ${String(sent)} daily mail(s)`);
      },
    });
  }

  /** @returns how many daily mails went out */
  async run(now: Date = new Date()): Promise<number> {
    await this.dueNotices.check(now);
    const users = await this.prisma.user.findMany({
      where: { disabledAt: null, emailMode: "DAILY" },
      select: { id: true, email: true, timezone: true, language: true, digestSentOn: true },
    });
    let sent = 0;
    for (const user of users) {
      const today = dateInZone(now, user.timezone);
      if (Number(timeInZone(now, user.timezone).slice(0, 2)) < DIGEST_HOUR) continue;
      if (user.digestSentOn && day(user.digestSentOn) >= today) continue;
      try {
        if (await this.sendFor(user, today, now)) sent += 1;
      } catch (error) {
        this.logger.error(`The daily mail of user ${user.id} failed: ${reasonOf(error)}`);
      }
    }
    return sent;
  }

  private async sendFor(
    user: { id: string; email: string; language: string; digestSentOn: Date | null },
    today: string,
    now: Date,
  ): Promise<boolean> {
    // With several servers the row of the user decides who sends the mail of this day.
    const claimed = await this.prisma.user.updateMany({
      where: {
        id: user.id,
        OR: [{ digestSentOn: null }, { digestSentOn: { lt: asDate(today) } }],
      },
      data: { digestSentOn: asDate(today) },
    });
    if (claimed.count === 0) return false;
    const giveBack = () =>
      this.prisma.user.updateMany({
        where: { id: user.id, digestSentOn: asDate(today) },
        data: { digestSentOn: user.digestSentOn },
      });

    const waiting = await this.prisma.notificationDelivery.findMany({
      where: { state: "DIGEST", channel: "EMAIL", notification: { userId: user.id } },
      include: withNotification,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const keep: Delivery[] = [];
    for (const delivery of waiting) {
      const reason = await reasonNotToSend(this.prisma, delivery);
      if (reason === null) keep.push(delivery);
      else await this.settle([delivery], { state: "SKIPPED", lastError: reason });
    }
    if (keep.length === 0) return false;

    const publicUrl = await this.system.publicUrl();
    if (publicUrl === null) {
      // The address of the app went missing: the mail waits until it is back.
      await giveBack();
      return false;
    }
    try {
      await this.mailer.send(
        mailFor(user.email, keep.map(mailItemOf), publicUrl, languageOf(user.language), true),
      );
    } catch (error) {
      if (error instanceof ChannelNotSetUpError) {
        await this.settle(keep, { state: "SKIPPED", lastError: "not set up" });
        return false;
      }
      // Tried again at the next full hour.
      await giveBack();
      this.logger.warn(`The daily mail of user ${user.id} waits: ${reasonOf(error)}`);
      return false;
    }
    await this.settle(keep, { state: "SENT", sentAt: now, lastError: null, attempts: 1 });
    return true;
  }

  private async settle(
    deliveries: readonly Delivery[],
    data: { state: "SENT" | "SKIPPED"; sentAt?: Date; lastError: string | null; attempts?: number },
  ): Promise<void> {
    await this.prisma.notificationDelivery.updateMany({
      where: { id: { in: deliveries.map((delivery) => delivery.id) }, state: "DIGEST" },
      data,
    });
  }
}
