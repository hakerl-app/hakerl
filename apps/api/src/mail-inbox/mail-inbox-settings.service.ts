import type {
  MailDropReason,
  MailInboxInfo,
  MailInboxSecurity,
  MailInboxSettings,
  MailInboxStatus,
  UpdateMailInboxRequest,
} from "@hakerl/shared";
import { MAIL_DROP_REASONS, MAIL_INBOX_SECURITIES } from "@hakerl/shared";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { z } from "zod";

import { SecretBox, SecretBoxError } from "../ai/secret-box.js";
import { ApiError } from "../common/api-error.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import { Prisma } from "../generated/prisma/client.js";

/** The keys in system_settings. */
const KEY = "mail-inbox";
const STATUS_KEY = "mail-inbox-status";
/** Separates the key of the IMAP password from other uses of APP_SECRET. */
const PASSWORD_PURPOSE = "hakerl:imap-password:v1";
/** From this length on a password shows its last four characters. */
const HINT_FROM = 12;
/** The longest error that is kept for the admin. */
const ERROR_MAX = 500;

const storedSchema = z.object({
  enabled: z.boolean(),
  address: z.string(),
  host: z.string(),
  port: z.number(),
  security: z.enum(MAIL_INBOX_SECURITIES),
  user: z.string(),
  /** The password, sealed with SecretBox; never the password itself. */
  passwordSealed: z.string().nullable(),
  passwordHint: z.string().nullable(),
  folder: z.string(),
  requireKey: z.boolean(),
});
type Stored = z.infer<typeof storedSchema>;

const statusSchema = z.object({
  lastRunAt: z.string().nullable(),
  lastError: z.string().nullable(),
  lastErrorAt: z.string().nullable(),
  day: z.string().nullable(),
  created: z.number(),
  dropped: z.partialRecord(z.enum(MAIL_DROP_REASONS), z.number()),
});

const EMPTY_STATUS: MailInboxStatus = {
  lastRunAt: null,
  lastError: null,
  lastErrorAt: null,
  day: null,
  created: 0,
  dropped: {},
};

/** What the intake of a mail needs to know of the mailbox. */
export interface MailIntakeOptions {
  /** The address of the mailbox, in lower case. */
  readonly address: string;
  readonly requireKey: boolean;
}

/** How to reach the mailbox: the IMAP server with the password in the clear. */
export interface MailboxConnection {
  readonly host: string;
  readonly port: number;
  readonly security: MailInboxSecurity;
  readonly user: string;
  readonly password: string;
  readonly folder: string;
}

/** What one fetch did: how many tasks, and how many mails were dropped for which reason. */
export interface MailRun {
  readonly created: number;
  readonly dropped: Partial<Record<MailDropReason, number>>;
}

/**
 * Einstellungen → System, "Postfach für Aufgaben" (F6, spec 4.21): the IMAP mailbox
 * that belongs to Hakerl, and what its fetching did. The password is sealed with a key from
 * APP_SECRET before it is stored and leaves this service only through connection().
 */
@Injectable()
export class MailInboxSettingsService {
  private readonly logger = new Logger("MailInbox");
  private readonly box: SecretBox | null;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) env: Env,
  ) {
    this.box = env.APP_SECRET ? new SecretBox(env.APP_SECRET, PASSWORD_PURPOSE) : null;
  }

  private async stored(): Promise<Stored | null> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: KEY } });
    // A value of another form counts as not set.
    return (row && storedSchema.safeParse(row.value).data) ?? null;
  }

  async status(): Promise<MailInboxStatus> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: STATUS_KEY } });
    return (row && statusSchema.safeParse(row.value).data) ?? EMPTY_STATUS;
  }

  async info(): Promise<MailInboxInfo> {
    const [stored, status] = await Promise.all([this.stored(), this.status()]);
    return { settings: stored ? settingsOf(stored) : null, status };
  }

  /**
   * Stores the mailbox. A password that is kept goes only to the server it was given for:
   * with another server, port, encryption or user it has to be typed again. Two admins who
   * save at the same time do not mix their fields.
   */
  async set(changes: UpdateMailInboxRequest): Promise<MailInboxInfo> {
    const box = this.box;
    if (!box) {
      throw new ApiError(
        409,
        "MAIL_INBOX_SECRET_MISSING",
        "APP_SECRET is not set on the server; the password of the mailbox cannot be stored",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hakerl:system-mail-inbox'))`;
      const row = await tx.systemSetting.findUnique({ where: { key: KEY } });
      const current = (row && storedSchema.safeParse(row.value).data) ?? null;
      const sameServer =
        current !== null &&
        current.host === changes.host &&
        current.port === changes.port &&
        current.security === changes.security &&
        current.user === changes.user;
      if (changes.password === undefined && !(sameServer && current.passwordSealed)) {
        throw new ApiError(
          400,
          "MAIL_INBOX_PASSWORD_REQUIRED",
          "The password of the mailbox is needed for this server and user",
        );
      }
      const password =
        changes.password === undefined
          ? {
              passwordSealed: current?.passwordSealed ?? null,
              passwordHint: current?.passwordHint ?? null,
            }
          : {
              passwordSealed: box.seal(changes.password),
              passwordHint:
                changes.password.length >= HINT_FROM ? changes.password.slice(-4) : null,
            };
      const next: Stored = {
        enabled: changes.enabled,
        address: changes.address,
        host: changes.host,
        port: changes.port,
        security: changes.security,
        user: changes.user,
        folder: changes.folder,
        requireKey: changes.requireKey,
        ...password,
      };
      await tx.systemSetting.upsert({
        where: { key: KEY },
        create: { key: KEY, value: next },
        update: { value: next },
      });
    });
    return this.info();
  }

  /** Removes the mailbox; its status goes with it. */
  async remove(): Promise<MailInboxInfo> {
    await this.prisma.systemSetting.deleteMany({ where: { key: { in: [KEY, STATUS_KEY] } } });
    return this.info();
  }

  /** What the intake needs, or null while no mailbox is switched on. */
  async intake(): Promise<MailIntakeOptions | null> {
    const stored = await this.stored();
    return stored?.enabled ? { address: stored.address, requireKey: stored.requireKey } : null;
  }

  /** The address of the mailbox for the own address of a person, or null without a mailbox. */
  async address(): Promise<string | null> {
    return (await this.intake())?.address ?? null;
  }

  /**
   * How to reach the mailbox. `onlyEnabled` leaves out a mailbox that is switched off (the
   * fetching); the test of the connection works without the switch.
   */
  async connection(onlyEnabled: boolean): Promise<MailboxConnection | null> {
    const stored = await this.stored();
    if (!stored || (onlyEnabled && !stored.enabled) || !stored.passwordSealed || !this.box) {
      return null;
    }
    try {
      return {
        host: stored.host,
        port: stored.port,
        security: stored.security,
        user: stored.user,
        password: this.box.open(stored.passwordSealed),
        folder: stored.folder,
      };
    } catch (error) {
      if (!(error instanceof SecretBoxError)) throw error;
      // APP_SECRET changed: the password has to be given again.
      this.logger.warn("The password of the mailbox cannot be opened; was APP_SECRET changed?");
      return null;
    }
  }

  /**
   * Counts one fetch into the status of the day. With `error` the mailbox could not be reached
   * or the fetch broke off; what was done before still counts, and the mails stay. The counts
   * belong to the day of `now` in UTC.
   */
  async recordRun(run: MailRun, now: Date, error: string | null = null): Promise<void> {
    const day = now.toISOString().slice(0, 10);
    await this.updateStatus((status) => {
      const same = status.day === day;
      const dropped: Partial<Record<MailDropReason, number>> = same ? { ...status.dropped } : {};
      for (const reason of MAIL_DROP_REASONS) {
        const count = run.dropped[reason] ?? 0;
        if (count > 0) dropped[reason] = (dropped[reason] ?? 0) + count;
      }
      return {
        lastRunAt: error === null ? now.toISOString() : status.lastRunAt,
        lastError: error === null ? null : error.slice(0, ERROR_MAX),
        lastErrorAt: error === null ? null : now.toISOString(),
        day,
        created: (same ? status.created : 0) + run.created,
        dropped,
      };
    });
  }

  private async updateStatus(change: (status: MailInboxStatus) => MailInboxStatus): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hakerl:mail-inbox-status'))`;
      const row = await tx.systemSetting.findUnique({ where: { key: STATUS_KEY } });
      const current = (row && statusSchema.safeParse(row.value).data) ?? EMPTY_STATUS;
      const next = change(current) as unknown as Prisma.InputJsonValue;
      await tx.systemSetting.upsert({
        where: { key: STATUS_KEY },
        create: { key: STATUS_KEY, value: next },
        update: { value: next },
      });
    });
  }
}

function settingsOf(stored: Stored): MailInboxSettings {
  return {
    enabled: stored.enabled,
    address: stored.address,
    host: stored.host,
    port: stored.port,
    security: stored.security,
    user: stored.user,
    hasPassword: stored.passwordSealed !== null,
    passwordHint: stored.passwordHint,
    folder: stored.folder,
    requireKey: stored.requireKey,
  };
}
