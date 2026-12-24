import { addDays, dateInZone, languageOf, timeInZone } from "@hakerl/shared";
import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";

import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";
import { switchesOf } from "../notifications/notification-prefs.js";
import { QueueService } from "../queue/queue.service.js";
import { SystemSettingsService } from "../system/system-settings.service.js";
import { MAX_ATTEMPTS, reasonOf, RETRY_MINUTES } from "./deliveries.service.js";
import { SendFailure, TeamsSender } from "./senders.js";
import { type CardLine, teamsCard } from "./teams-card.js";
import { TeamsWebhooks } from "./teams-webhooks.js";

/** The kinds the Teams channel reports (spec 7). */
type TeamsKind = "TASK_CREATED" | "TASK_DONE" | "OVERDUE";

/** Name of the queue that looks for overdue tasks for the Teams channels. */
export const TEAMS_OVERDUE_JOB = "teams-overdue";
/** From this hour on the clocks of the owner, overdue tasks are reported. */
const OVERDUE_HOUR = 7;
const PORTION_SIZE = 50;
const LEASE_MS = 5 * 60_000;

const day = (date: Date) => date.toISOString().slice(0, 10);

/** Whether the owner of the project wants this kind in its Teams channel. */
async function ownerWants(
  db: Prisma.TransactionClient,
  ownerId: string,
  type: TeamsKind,
): Promise<boolean> {
  const stored = await db.notificationSetting.findUnique({
    where: { userId_type: { userId: ownerId, type } },
    select: { inApp: true, email: true, push: true, teams: true },
  });
  return switchesOf(stored ?? undefined, type).teams;
}

/**
 * Stores a report for the Teams channel of the task's project (D10), in the transaction of the
 * change: only for a project with a channel that is not archived, and when its owner has the
 * kind switched on. The own action counts as well: the channel is shared.
 */
export async function queueTeamsReport(
  tx: Prisma.TransactionClient,
  report: {
    readonly projectId: string;
    readonly taskId: string;
    readonly type: "TASK_CREATED" | "TASK_DONE";
    readonly actorId: string | null;
  },
): Promise<boolean> {
  const project = await tx.project.findUnique({
    where: { id: report.projectId },
    select: { ownerId: true, archivedAt: true, deletedAt: true, teamsWebhookSealed: true },
  });
  if (!project?.teamsWebhookSealed || project.archivedAt || project.deletedAt) return false;
  if (!(await ownerWants(tx, project.ownerId, report.type))) return false;
  await tx.teamsMessage.create({
    data: {
      projectId: report.projectId,
      taskId: report.taskId,
      type: report.type,
      actorId: report.actorId,
    },
  });
  return true;
}

const forSending = {
  task: { select: { title: true, dueDate: true, done: true, deletedAt: true, projectId: true } },
  actor: { select: { name: true } },
  project: {
    select: {
      id: true,
      name: true,
      ownerId: true,
      owner: { select: { language: true } },
      archivedAt: true,
      deletedAt: true,
      teamsWebhookSealed: true,
    },
  },
} satisfies Prisma.TeamsMessageInclude;
type Waiting = Prisma.TeamsMessageGetPayload<{ include: typeof forSending }>;

/**
 * The Teams channels of the projects (D10): sends what waits, one card per project and run,
 * and once an hour looks for tasks that became overdue. Checked again right before sending:
 * the task is not in the trash and still in the project, the project is not archived and still
 * has its channel, and the owner still wants the kind.
 */
@Injectable()
export class TeamsOutbox implements OnModuleInit {
  private readonly logger = new Logger("TeamsChannel");

  constructor(
    private readonly prisma: PrismaService,
    private readonly sender: TeamsSender,
    private readonly webhooks: TeamsWebhooks,
    private readonly system: SystemSettingsService,
    private readonly queue: QueueService,
  ) {}

  onModuleInit(): void {
    this.queue.every({
      name: TEAMS_OVERDUE_JOB,
      cron: "0 * * * *",
      expireInSeconds: 900,
      run: async () => {
        const found = await this.findOverdue();
        if (found > 0) this.logger.log(`Found ${String(found)} overdue task(s) for Teams`);
      },
    });
  }

  /**
   * Stores "überfällig" for the open tasks of every project with a channel whose due day has
   * passed, from 07:00 on the clocks of the owner: once per task and due date.
   *
   * @returns how many reports were stored
   */
  async findOverdue(now: Date = new Date()): Promise<number> {
    const projects = await this.prisma.project.findMany({
      where: {
        teamsWebhookSealed: { not: null },
        archivedAt: null,
        deletedAt: null,
        kind: { not: "INBOX" },
      },
      select: { id: true, ownerId: true, owner: { select: { timezone: true } } },
    });
    let stored = 0;
    for (const project of projects) {
      const zone = project.owner.timezone;
      if (Number(timeInZone(now, zone).slice(0, 2)) < OVERDUE_HOUR) continue;
      if (!(await ownerWants(this.prisma, project.ownerId, "OVERDUE"))) continue;
      const today = dateInZone(now, zone);
      const tasks = await this.prisma.task.findMany({
        where: {
          projectId: project.id,
          done: false,
          deletedAt: null,
          archivedAt: null,
          // A due moment is stored with its day where it was set; in the owner's zone it can
          // be a day earlier. The exact check follows below.
          dueDate: { not: null, lt: new Date(`${addDays(today, 1)}T00:00:00.000Z`) },
          // Imported with a due date that had already come (F3): the channel hears nothing.
          dueQuiet: false,
        },
        select: { id: true, dueDate: true, dueAt: true },
      });
      const overdue = tasks.flatMap((task) => {
        const due = task.dueAt
          ? dateInZone(task.dueAt, zone)
          : task.dueDate
            ? day(task.dueDate)
            : null;
        // Once per task and due date: the key is the stored due value, whatever the zone of
        // the owner is now.
        const stored = task.dueAt
          ? task.dueAt.toISOString()
          : task.dueDate
            ? day(task.dueDate)
            : null;
        return due !== null && due < today && stored !== null ? [{ task, key: stored }] : [];
      });
      if (overdue.length === 0) continue;
      const { count } = await this.prisma.teamsMessage.createMany({
        data: overdue.map(({ task, key }) => ({
          projectId: project.id,
          taskId: task.id,
          type: "OVERDUE" as const,
          dedupeKey: `OVERDUE:${task.id}:${key}`,
        })),
        skipDuplicates: true,
      });
      stored += count;
    }
    return stored;
  }

  /** Sends what waits, one card per project. @returns how many reports went out */
  async run(now: Date = new Date()): Promise<number> {
    const held = new Date(now.getTime() + LEASE_MS);
    const ids = (
      await this.prisma.$queryRaw<{ id: string }[]>`
        UPDATE teams_messages
        SET attempts = attempts + 1, next_attempt_at = ${held}
        WHERE id IN (
          SELECT id FROM teams_messages
          WHERE state = 'PENDING' AND next_attempt_at <= ${now}
          ORDER BY next_attempt_at, id
          LIMIT ${PORTION_SIZE}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id`
    ).map((row) => row.id);
    if (ids.length === 0) return 0;
    const waiting = await this.prisma.teamsMessage.findMany({
      where: { id: { in: ids } },
      include: forSending,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const byProject = new Map<string, Waiting[]>();
    for (const message of waiting) {
      byProject.set(message.projectId, [...(byProject.get(message.projectId) ?? []), message]);
    }
    let sent = 0;
    for (const messages of byProject.values()) {
      try {
        sent += await this.sendProject(messages, now, held);
      } catch (error) {
        this.logger.error(`Teams reports could not be settled: ${reasonOf(error)}`);
      }
    }
    return sent;
  }

  private async sendProject(
    claimed: readonly Waiting[],
    now: Date,
    claimedHeld: Date,
  ): Promise<number> {
    // Held anew right before sending, as long as they are still this run's (see
    // DeliveriesService.renew): what another run took over meanwhile is not sent twice.
    const next = new Date(Math.max(claimedHeld.getTime() + 1, Date.now() + LEASE_MS));
    const owned = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE teams_messages
      SET next_attempt_at = ${next}
      WHERE id IN (${Prisma.join(claimed.map((message) => Prisma.sql`${message.id}::uuid`))})
        AND state = 'PENDING' AND next_attempt_at = ${claimedHeld}
      RETURNING id`;
    const kept = new Set(owned.map((row) => row.id));
    const messages = claimed.filter((message) => kept.has(message.id));
    const held = next;
    const first = messages[0];
    if (!first) return 0;
    const { project } = first;
    const keep: Waiting[] = [];
    for (const message of messages) {
      const reason = await this.reasonToSkip(message);
      if (reason === null) keep.push(message);
      else await this.settle([message], held, { state: "SKIPPED", lastError: reason });
    }
    if (keep.length === 0) return 0;
    const url = project.teamsWebhookSealed ? this.webhooks.open(project.teamsWebhookSealed) : null;
    if (url === null) {
      await this.settle(keep, held, { state: "SKIPPED", lastError: "address unreadable" });
      return 0;
    }
    const publicUrl = await this.system.publicUrl();
    const lines: CardLine[] = keep.map((message) => ({
      type: message.type,
      title: message.task.title,
      due: message.task.dueDate ? day(message.task.dueDate) : null,
      actorName: message.actor?.name ?? null,
    }));
    const link = publicUrl
      ? keep.length === 1
        ? `${publicUrl}/tasks/${keep[0]?.taskId ?? first.taskId}`
        : `${publicUrl}/projects/${project.id}`
      : null;
    try {
      await this.sender.post(
        url,
        teamsCard({
          projectName: project.name,
          language: languageOf(project.owner.language),
          lines,
          link,
        }),
      );
    } catch (error) {
      for (const message of keep) {
        const final = error instanceof SendFailure && error.final;
        if (final || message.attempts >= MAX_ATTEMPTS) {
          await this.settle([message], held, { state: "FAILED", lastError: reasonOf(error) });
          this.logger.warn(
            `Teams report ${message.id} failed for good after ${String(message.attempts)} ` +
              `attempt(s): ${reasonOf(error)}`,
          );
        } else {
          const minutes = RETRY_MINUTES[message.attempts - 1] ?? 120;
          await this.settle([message], held, {
            nextAttemptAt: new Date(now.getTime() + minutes * 60_000),
            lastError: reasonOf(error),
          });
        }
      }
      return 0;
    }
    await this.settle(keep, held, { state: "SENT", sentAt: now, lastError: null });
    return keep.length;
  }

  /** Why a report must not go out now, or null when it may. */
  private async reasonToSkip(message: Waiting): Promise<string | null> {
    const { project, task } = message;
    if (!project.teamsWebhookSealed) return "no channel";
    if (project.archivedAt || project.deletedAt) return "project archived";
    if (task.deletedAt !== null) return "in the trash";
    if (task.projectId !== message.projectId) return "moved away";
    if (message.type === "TASK_DONE" && !task.done) return "opened again";
    if (message.type === "OVERDUE" && task.done) return "done meanwhile";
    const type = message.type as TeamsKind;
    return (await ownerWants(this.prisma, project.ownerId, type)) ? null : "switched off";
  }

  /** Writes the result for the reports that are still waiting and still this run's. */
  private async settle(
    messages: readonly Waiting[],
    held: Date,
    data: Prisma.TeamsMessageUpdateManyMutationInput,
  ): Promise<void> {
    await this.prisma.teamsMessage.updateMany({
      where: {
        id: { in: messages.map((message) => message.id) },
        state: "PENDING",
        nextAttemptAt: held,
      },
      data,
    });
  }
}
