import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { PrismaService } from "../database/prisma.service.js";
import { QueueService } from "../queue/queue.service.js";
import { SESSION_IDLE_MS } from "./session-cookie.js";

/** Name of the queue that removes sessions that ran out. */
export const SESSIONS_CLEANUP_JOB = "sessions-cleanup";

/**
 * Removes sessions that were not used for 30 days, once an hour. A session that ran out
 * cannot be used any more, but its row stayed until its cookie came back, and with it the
 * devices it signed up for push (D5): they go with it now.
 */
@Injectable()
export class SessionsCleanup implements OnModuleInit {
  private readonly logger = new Logger(SessionsCleanup.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: SESSIONS_CLEANUP_JOB,
      // Minute 23: away from the full hour, when other jobs tend to run.
      cron: "23 * * * *",
      expireInSeconds: 300,
      run: async () => {
        const count = await this.removeExpired();
        if (count > 0) this.logger.log(`Removed ${String(count)} session(s) that ran out`);
        const tokens = await this.removeExpiredTokens();
        if (tokens > 0) this.logger.log(`Removed ${String(tokens)} access token(s) that ran out`);
      },
    });
  }

  /** @returns how many sessions were removed */
  async removeExpired(now: Date = new Date()): Promise<number> {
    const { count } = await this.prisma.session.deleteMany({
      where: { lastUsedAt: { lte: new Date(now.getTime() - SESSION_IDLE_MS) } },
    });
    return count;
  }

  /** Access tokens past their end (F5); they are refused anyway, this only tidies up. */
  async removeExpiredTokens(now: Date = new Date()): Promise<number> {
    const { count } = await this.prisma.apiToken.deleteMany({ where: { expiresAt: { lte: now } } });
    return count;
  }
}
