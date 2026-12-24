import { join } from "node:path";

import { BACKUP_MAX_AGE_HOURS, type BackupInfo } from "@hakerl/shared";
import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";

import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { NotificationsService } from "../notifications/notifications.service.js";
import { QueueService } from "../queue/queue.service.js";
import { readStatusFile } from "./status-file.js";

export const BACKUP_WATCH_JOB = "backup-watch";
const HOUR_MS = 60 * 60 * 1000;

/** What scripts/backup.sh leaves behind after every run. */
const recordSchema = z.object({
  format: z.literal("1"),
  result: z.enum(["ok", "failed"]),
  ranAt: z.iso.datetime(),
  goodAt: z.iso.datetime().nullable(),
  goodBytes: z.coerce.number().int().min(0).nullable().catch(null),
});

/**
 * Watches the backups of the server (I11, docs/SICHERUNG.md). The backup runs on the host; the
 * API only reads what it left behind. A failed run or a missed night is told to the admins, at
 * most once a day. Where no backup was ever seen nobody is told: the settings show how to set
 * it up.
 */
@Injectable()
export class BackupService implements OnModuleInit {
  private readonly logger = new Logger(BackupService.name);
  private readonly dir: string | null;

  constructor(
    @Inject(ENV) env: Env,
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly live: LiveEventsService,
    private readonly queue: QueueService,
  ) {
    this.dir = env.UPDATE_DIR ?? null;
  }

  onModuleInit(): void {
    this.queue.every({
      name: BACKUP_WATCH_JOB,
      cron: "23 * * * *",
      expireInSeconds: 60,
      run: async () => {
        await this.watch();
      },
    });
  }

  async info(now = new Date()): Promise<BackupInfo> {
    const values =
      this.dir === null ? null : await readStatusFile(join(this.dir, "status", "backup"));
    const parsed = recordSchema.safeParse(values);
    if (!parsed.success) return { state: "NEVER", ranAt: null, goodAt: null, goodBytes: null };
    const { result, ranAt, goodAt, goodBytes } = parsed.data;
    const old =
      goodAt === null || now.getTime() - Date.parse(goodAt) > BACKUP_MAX_AGE_HOURS * HOUR_MS;
    return {
      state: result === "failed" ? "FAILED" : old ? "OLD" : "OK",
      ranAt,
      goodAt,
      goodBytes: goodAt === null ? null : goodBytes,
    };
  }

  /** Tells every active admin about a problem; the key sees to it that it is once a day. */
  async watch(now = new Date()): Promise<void> {
    const { state, goodAt } = await this.info(now);
    if (state === "OK" || state === "NEVER") return;
    const admins = await this.prisma.user.findMany({
      where: { role: "ADMIN", disabledAt: null },
      select: { id: true },
    });
    const today = now.toISOString().slice(0, 10);
    const told = await this.prisma.$transaction((tx) =>
      this.notifications.notify(tx, {
        type: "BACKUP_PROBLEM",
        recipients: admins.map((admin) => admin.id),
        actorId: null,
        // When the last good backup was; the interface writes the day out.
        title: goodAt ?? "never",
        dedupeKey: (userId) => `backup:${today}:${userId}`,
      }),
    );
    this.live.notifications(told);
    this.logger.warn(`There is no fresh backup (${state})`);
  }
}
