import { languageOf, mondayOf, WEEK_REPORT_PARTS } from "@hakerl/shared";
import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { reasonOf } from "../channels/deliveries.service.js";
import { ChannelNotSetUpError, Mailer } from "../channels/senders.js";
import { PrismaService } from "../database/prisma.service.js";
import { weekMailTime } from "../notifications/week-mail-time.js";
import { QueueService } from "../queue/queue.service.js";
import { SystemSettingsService } from "../system/system-settings.service.js";
import { weekMailFor } from "./week-mail.js";
import { WeekReportService } from "./week-report.service.js";

/** Name of the job that sends the weekly reports. */
export const WEEK_MAIL_JOB = "week-mail";

const asDate = (value: string) => new Date(`${value}T00:00:00.000Z`);

interface Receiver {
  readonly id: string;
  readonly email: string;
  readonly timezone: string;
  readonly language: string;
  readonly weekMailSentOn: Date | null;
}

/**
 * The weekly report by e-mail (D12): for everybody who switched it on, on Friday from 15:00 on
 * their own clocks. The job runs every hour; after a standstill the weekend makes up for it.
 * Everybody gets one mail a week; with several servers the row of the user decides who sends.
 * A report without a single task is not sent. A mail that fails is tried again the next hour.
 */
@Injectable()
export class WeekMailService implements OnModuleInit {
  private readonly logger = new Logger("WeekMail");

  constructor(
    private readonly prisma: PrismaService,
    private readonly reports: WeekReportService,
    private readonly mailer: Mailer,
    private readonly system: SystemSettingsService,
    private readonly queue: QueueService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: WEEK_MAIL_JOB,
      cron: "0 * * * *",
      expireInSeconds: 900,
      run: async () => {
        const sent = await this.run();
        if (sent > 0) this.logger.log(`Sent ${String(sent)} weekly report(s)`);
      },
    });
  }

  /** @returns how many reports went out */
  async run(now: Date = new Date()): Promise<number> {
    const users = await this.prisma.user.findMany({
      where: { disabledAt: null, weekMail: true },
      select: { id: true, email: true, timezone: true, language: true, weekMailSentOn: true },
    });
    let sent = 0;
    for (const user of users) {
      const { today, reached } = weekMailTime(now, user.timezone);
      if (!reached) continue;
      try {
        if (await this.sendFor(user, today, now)) sent += 1;
      } catch (error) {
        this.logger.error(`The weekly report of user ${user.id} failed: ${reasonOf(error)}`);
      }
    }
    return sent;
  }

  private async sendFor(user: Receiver, today: string, now: Date): Promise<boolean> {
    const week = asDate(mondayOf(today));
    const claimed = await this.prisma.user.updateMany({
      where: {
        id: user.id,
        weekMail: true,
        OR: [{ weekMailSentOn: null }, { weekMailSentOn: { lt: week } }],
      },
      data: { weekMailSentOn: week },
    });
    if (claimed.count === 0) return false;
    const giveBack = () =>
      this.prisma.user.updateMany({
        where: { id: user.id, weekMailSentOn: week },
        data: { weekMailSentOn: user.weekMailSentOn },
      });
    try {
      const publicUrl = await this.system.publicUrl();
      if (publicUrl === null) {
        // The address of the app went missing: the mail waits until it is back.
        await giveBack();
        return false;
      }
      const report = await this.reports.report(user, { week: today, scope: "all" }, now);
      if (WEEK_REPORT_PARTS.every((part) => report[part].total === 0)) return false;
      await this.mailer.send(weekMailFor(user.email, report, publicUrl, languageOf(user.language)));
      return true;
    } catch (error) {
      if (error instanceof ChannelNotSetUpError) return false;
      await giveBack();
      this.logger.warn(`The weekly report of user ${user.id} waits: ${reasonOf(error)}`);
      return false;
    }
  }
}
