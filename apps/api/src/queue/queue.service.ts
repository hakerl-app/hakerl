import { Inject, Injectable, Logger, type OnApplicationShutdown } from "@nestjs/common";
import { PgBoss } from "pg-boss";

import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";

/** Background work that runs on a schedule. */
export interface RecurringJob {
  /** Name of the queue, e.g. "trash-purge". Letters, digits and hyphens. */
  readonly name: string;
  /** When to run: cron expression with five fields, read in UTC. Example: "17 * * * *". */
  readonly cron: string;
  /**
   * How long one run may take before the queue gives up on it, in seconds. Also the longest
   * the work pauses when the server dies in the middle of a run.
   */
  readonly expireInSeconds: number;
  /** The work itself. It must be safe to run twice: a run can be repeated after a crash. */
  readonly run: () => Promise<void>;
}

export interface QueueStartOptions {
  /** How often the workers look for due jobs, in seconds (at least 0.5). */
  readonly pollingIntervalSeconds?: number;
}

/**
 * The background service (plan, Phase 3): a job queue in PostgreSQL (pg-boss, schema
 * "pgboss"). No Redis. Feature modules register their recurring work with every() while the
 * application is built; the server process starts the queue with start(). Command-line runs
 * and tests do not start it unless they ask for it.
 *
 * Each job has its own queue with the policy "exclusive": at most one run is waiting or
 * active. So runs never pile up, and with several API servers only one of them does the work.
 */
@Injectable()
export class QueueService implements OnApplicationShutdown {
  private readonly logger = new Logger("Queue");
  private readonly jobs = new Map<string, RecurringJob>();
  private boss: PgBoss | null = null;

  constructor(@Inject(ENV) private readonly env: Env) {}

  /** Registers recurring work. Call it from onModuleInit, before the queue starts. */
  every(job: RecurringJob): void {
    if (this.jobs.has(job.name)) throw new Error(`Recurring job "${job.name}" is registered twice`);
    if (this.boss) throw new Error("Recurring jobs must be registered before the queue starts");
    this.jobs.set(job.name, job);
  }

  /** Names of the registered jobs. */
  get jobNames(): readonly string[] {
    return [...this.jobs.keys()];
  }

  /** Installs or updates the queue tables, stores the schedules and starts the workers. */
  async start(options: QueueStartOptions = {}): Promise<void> {
    if (this.boss) return;
    const boss = new PgBoss({
      connectionString: this.env.DATABASE_URL,
      schema: "pgboss",
      application_name: "hakerl-queue",
      max: 4,
    });
    boss.on("error", (error) => {
      this.logger.error(`Queue error: ${error.message}`);
    });
    // For example a run that took longer than its time limit, or a growing backlog.
    boss.on("warning", (warning) => {
      this.logger.warn(`Queue warning: ${warning.message} ${JSON.stringify(warning.data)}`);
    });
    await boss.start({ attempts: 5 });
    for (const job of this.jobs.values()) {
      const settings = {
        // A failed run is not repeated at once: the next scheduled run does the work.
        retryLimit: 0,
        expireInSeconds: job.expireInSeconds,
        // Finished runs are of no interest after an hour.
        deleteAfterSeconds: 3600,
      };
      await boss.createQueue(job.name, { policy: "exclusive", ...settings });
      await boss.updateQueue(job.name, settings);
      // "once": after a pause (deploy, restart) the missed runs are made up by a single one.
      await boss.schedule(job.name, job.cron, null, { tz: "UTC", missed: "once" });
      await boss.work(
        job.name,
        { pollingIntervalSeconds: options.pollingIntervalSeconds ?? 5 },
        async () => {
          try {
            await job.run();
          } catch (error) {
            // pg-boss records the failure in its table; the log is where an operator looks.
            this.logger.error(
              `Job "${job.name}" failed: ${error instanceof Error ? error.message : String(error)}`,
              error instanceof Error ? error.stack : undefined,
            );
            throw error;
          }
        },
      );
    }
    this.boss = boss;
    this.logger.log(`Queue started with ${this.jobs.size} recurring job(s)`);
  }

  /**
   * Asks for a run right now, outside the schedule. Nothing is added when a run is already
   * waiting or active.
   * @returns false when the queue is not running or a run was already pending
   */
  async trigger(name: string): Promise<boolean> {
    if (!this.boss || !this.jobs.has(name)) return false;
    return (await this.boss.send(name)) !== null;
  }

  /**
   * Asks for a run soon and makes sure one comes after this moment: a request made while a run
   * is active is refused (one run at a time), and that run may have looked for work already.
   * So the request is made again after two and after five seconds, while it is refused.
   * Never throws; the schedule catches up when all of this fails.
   */
  nudge(name: string): void {
    const tries = [0, 2000, 5000];
    const attempt = (index: number): void => {
      const delay = tries[index];
      if (delay === undefined) return;
      setTimeout(() => {
        this.trigger(name)
          .then((sent) => {
            if (!sent && this.boss) attempt(index + 1);
          })
          .catch(() => undefined);
      }, delay).unref();
    };
    attempt(0);
  }

  /** The stored schedules as "name cron", for checks. */
  async schedules(): Promise<string[]> {
    if (!this.boss) return [];
    return (await this.boss.getSchedules()).map((entry) => `${entry.name} ${entry.cron}`).sort();
  }

  /** Lets running jobs finish, then closes the connections of the queue. */
  async stop(): Promise<void> {
    const boss = this.boss;
    this.boss = null;
    if (boss) await boss.stop({ graceful: true, timeout: 10_000 });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.stop();
  }
}
