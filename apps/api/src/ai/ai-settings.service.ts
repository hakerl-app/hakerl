import {
  AI_DEFAULTS,
  type AiSettingsInfo,
  type AiStatus,
  aiBudgetState,
  dateInZone,
  type UpdateAiSettingsRequest,
  zonedTimeToInstant,
} from "@hakerl/shared";
import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { type AuditBy, type AuditInput, recordAudit } from "../audit/audit-entry.js";
import { ApiError } from "../common/api-error.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import { SecretBox, SecretBoxError } from "./secret-box.js";

/** The key of the AI settings in system_settings. */
const SETTINGS_KEY = "ai";
/** Separates the encryption key of the API key from other uses of APP_SECRET. */
const SECRET_PURPOSE = "hakerl:ai-api-key";

const price = z.object({ input: z.number(), output: z.number() });

/**
 * The AI settings as they are stored. A new installation has no row: then every value is
 * the one of spec 6.2 (AI_DEFAULTS), with the AI switched off and no key.
 */
const storedSchema = z.object({
  enabled: z.boolean().default(false),
  /** The API key, sealed with SecretBox; never the key itself. */
  apiKeySealed: z.string().nullable().default(null),
  /** The last four characters of the key, to recognise it. */
  apiKeyHint: z.string().nullable().default(null),
  monthlyBudgetUsd: z.number().default(AI_DEFAULTS.monthlyBudgetUsd),
  dailyLimit: z.number().int().default(AI_DEFAULTS.dailyLimit),
  perMinuteLimit: z.number().int().default(AI_DEFAULTS.perMinuteLimit),
  maxInputChars: z.number().int().default(AI_DEFAULTS.maxInputChars),
  /** Images to the AI (K13) and speech input (K12): off until the admin allows them. */
  allowImages: z.boolean().default(false),
  allowVoice: z.boolean().default(false),
  /** The web search (K10): off until the admin allows it. */
  webSearch: z
    .object({
      allowed: z.boolean(),
      maxSearches: z.number().int(),
      pricePerThousandUsd: z.number(),
      domains: z.array(z.string()),
    })
    .default({ ...AI_DEFAULTS.webSearch, domains: [] }),
  // Functions that came later start with their default model in settings stored before.
  models: z
    .object({
      ELABORATE: z.string(),
      PROJECT: z.string(),
      SUMMARY: z.string(),
      DAY_PLAN: z.string(),
      SHRED: z.string().default(AI_DEFAULTS.models.SHRED),
      RISK: z.string().default(AI_DEFAULTS.models.RISK),
      TASKS_TEXT: z.string().default(AI_DEFAULTS.models.TASKS_TEXT),
      TASKS_IMAGE: z.string().default(AI_DEFAULTS.models.TASKS_IMAGE),
      MERGE: z.string().default(AI_DEFAULTS.models.MERGE),
      HANDOVER: z.string().default(AI_DEFAULTS.models.HANDOVER),
      PROJECT_EXTEND: z.string().default(AI_DEFAULTS.models.PROJECT_EXTEND),
      PROJECT_STATUS: z.string().default(AI_DEFAULTS.models.PROJECT_STATUS),
    })
    .default(AI_DEFAULTS.models),
  prices: z.record(z.string(), price).default(AI_DEFAULTS.prices),
});
export type StoredAiSettings = z.infer<typeof storedSchema>;

/** The calendar month of an instant in UTC, e.g. "2026-11": the month of the budget. */
export const budgetMonth = (instant: Date): string => instant.toISOString().slice(0, 7);

/** The fields of a change that are given; the ones left out must not overwrite anything. */
const given = <T extends object>(change: T) =>
  Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };

/** What the reads of this service go through: the pool, or the client of a transaction. */
type Reader = Pick<Prisma.TransactionClient, "systemSetting" | "aiCall" | "user" | "project">;

/**
 * The AI settings of the installation (K6): the global switch, the encrypted API key, model
 * and price per function, the monthly budget and the daily limit per user. Also answers
 * whether somebody may use the AI right now.
 *
 * The API key is sealed with a key from APP_SECRET before it is stored, and it leaves this
 * service only through apiKey(), for the call to Anthropic. No answer of the API carries it.
 */
@Injectable()
export class AiSettingsService {
  private readonly box: SecretBox | null;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) env: Env,
  ) {
    this.box = env.APP_SECRET ? new SecretBox(env.APP_SECRET, SECRET_PURPOSE) : null;
  }

  /**
   * The stored settings, completed with the defaults.
   *
   * @param db the connection to read through: inside a transaction its own client, so that
   *   the transaction never waits for a second connection of the pool
   */
  async stored(db: Reader = this.prisma): Promise<StoredAiSettings> {
    const row = await db.systemSetting.findUnique({ where: { key: SETTINGS_KEY } });
    return storedSchema.parse(row?.value ?? {});
  }

  /**
   * Changes the stored settings. Changes run one after the other, so that two admins who
   * save at the same time do not undo each other's fields.
   */
  private change(
    edit: (current: StoredAiSettings) => StoredAiSettings,
    audit?: AuditInput,
  ): Promise<StoredAiSettings> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hakerl:ai-settings'))`;
      const row = await tx.systemSetting.findUnique({ where: { key: SETTINGS_KEY } });
      const next = edit(storedSchema.parse(row?.value ?? {}));
      await tx.systemSetting.upsert({
        where: { key: SETTINGS_KEY },
        create: { key: SETTINGS_KEY, value: next },
        update: { value: next },
      });
      if (audit) await recordAudit(tx, audit);
      return next;
    });
  }

  /** What the calls of the month of this instant have cost so far, in US dollars. */
  async spentUsd(now: Date, db: Reader = this.prisma): Promise<number> {
    const { _sum } = await db.aiCall.aggregate({
      _sum: { costUsd: true },
      where: { createdAt: { gte: new Date(`${budgetMonth(now)}-01T00:00:00.000Z`) } },
    });
    return Number(_sum.costUsd ?? 0);
  }

  private async describe(stored: StoredAiSettings, now: Date): Promise<AiSettingsInfo> {
    const spentUsd = await this.spentUsd(now);
    return {
      enabled: stored.enabled,
      hasKey: stored.apiKeySealed !== null,
      keyHint: stored.apiKeyHint,
      secretConfigured: this.box !== null,
      monthlyBudgetUsd: stored.monthlyBudgetUsd,
      dailyLimit: stored.dailyLimit,
      perMinuteLimit: stored.perMinuteLimit,
      maxInputChars: stored.maxInputChars,
      allowImages: stored.allowImages,
      allowVoice: stored.allowVoice,
      webSearch: stored.webSearch,
      models: stored.models,
      prices: stored.prices,
      month: budgetMonth(now),
      spentUsd,
      budgetState: aiBudgetState(spentUsd, stored.monthlyBudgetUsd),
    };
  }

  /** The settings for the admin, with the state of the running month. Never the key. */
  async info(now = new Date()): Promise<AiSettingsInfo> {
    return this.describe(await this.stored(), now);
  }

  /** Changes switch, limits, models or prices. Every model in use needs a price. */
  async update(
    changes: UpdateAiSettingsRequest,
    by: AuditBy = {},
    now = new Date(),
  ): Promise<AiSettingsInfo> {
    // Names of the fields and the switch, no prices or models: what changed, not to what.
    const fields = Object.keys(changes).filter(
      (key) => changes[key as keyof UpdateAiSettingsRequest] !== undefined,
    );
    const audit: AuditInput = {
      kind: "AI_SETTINGS",
      actorId: by.actorId,
      client: by.client,
      details: { fields, ...(changes.enabled === undefined ? {} : { enabled: changes.enabled }) },
    };
    const next = await this.change((current) => {
      const merged = {
        ...current,
        ...(changes.enabled === undefined ? {} : { enabled: changes.enabled }),
        ...(changes.monthlyBudgetUsd === undefined
          ? {}
          : { monthlyBudgetUsd: changes.monthlyBudgetUsd }),
        ...(changes.dailyLimit === undefined ? {} : { dailyLimit: changes.dailyLimit }),
        ...(changes.perMinuteLimit === undefined ? {} : { perMinuteLimit: changes.perMinuteLimit }),
        ...(changes.maxInputChars === undefined ? {} : { maxInputChars: changes.maxInputChars }),
        ...(changes.allowImages === undefined ? {} : { allowImages: changes.allowImages }),
        ...(changes.allowVoice === undefined ? {} : { allowVoice: changes.allowVoice }),
        ...(changes.webSearch === undefined
          ? {}
          : { webSearch: { ...current.webSearch, ...given(changes.webSearch) } }),
        // The functions left out keep their model.
        ...(changes.models === undefined
          ? {}
          : { models: { ...current.models, ...given(changes.models) } }),
        ...(changes.prices === undefined ? {} : { prices: changes.prices }),
      };
      // Without a price the cost of a call could not be counted against the budget.
      const unpriced = [...new Set(Object.values(merged.models))].filter(
        (model) => !(model in merged.prices),
      );
      if (unpriced.length > 0) {
        throw new ApiError(400, "AI_PRICE_MISSING", "A model in use has no price", {
          models: unpriced,
        });
      }
      return merged;
    }, audit);
    return this.describe(next, now);
  }

  /** Stores a new API key, encrypted. Needs APP_SECRET on the server. */
  async setKey(apiKey: string, by: AuditBy = {}, now = new Date()): Promise<AiSettingsInfo> {
    const box = this.box;
    if (!box) {
      throw new ApiError(
        409,
        "AI_SECRET_MISSING",
        "APP_SECRET is not set on the server; the key cannot be stored",
      );
    }
    const next = await this.change(
      (current) => ({ ...current, apiKeySealed: box.seal(apiKey), apiKeyHint: apiKey.slice(-4) }),
      // That a key was set, never the key or its last characters.
      { kind: "AI_KEY_SET", actorId: by.actorId, client: by.client },
    );
    return this.describe(next, now);
  }

  /** Forgets the API key. The AI is unusable until a new one is stored. */
  async removeKey(by: AuditBy = {}, now = new Date()): Promise<AiSettingsInfo> {
    const next = await this.change(
      (current) => ({ ...current, apiKeySealed: null, apiKeyHint: null }),
      { kind: "AI_KEY_REMOVED", actorId: by.actorId, client: by.client },
    );
    return this.describe(next, now);
  }

  /**
   * The API key in the clear, for the call to Anthropic only; null when none is stored.
   * A key that cannot be read any more (APP_SECRET was changed) is refused with its own code.
   */
  async apiKey(): Promise<string | null> {
    const { apiKeySealed } = await this.stored();
    if (apiKeySealed === null) return null;
    try {
      if (!this.box) throw new SecretBoxError("APP_SECRET is not set");
      return this.box.open(apiKeySealed);
    } catch (error) {
      if (!(error instanceof SecretBoxError)) throw error;
      throw new ApiError(
        409,
        "AI_KEY_UNREADABLE",
        "The stored API key cannot be read; APP_SECRET has changed. Enter the key again.",
      );
    }
  }

  /**
   * How many AI calls the user has started since their day began, on their own clocks.
   *
   * Who has moved their clock to another time zone within the last 24 hours is measured by
   * those 24 hours instead: a new zone must not begin a new day at will, or the daily limit
   * would be no limit (K8).
   */
  async callsToday(
    user: { id: string; timezone: string },
    now: Date,
    db: Reader = this.prisma,
  ): Promise<number> {
    const dayStart = zonedTimeToInstant(dateInZone(now, user.timezone), "00:00", user.timezone);
    const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const moved = await db.user.findUnique({
      where: { id: user.id },
      select: { timezoneChangedAt: true },
    });
    const movedLately = moved?.timezoneChangedAt != null && moved.timezoneChangedAt > dayAgo;
    const since = movedLately && dayAgo < dayStart ? dayAgo : dayStart;
    // "Verbindung prüfen" (I12) costs money, but takes none of the admin's calls.
    return db.aiCall.count({
      where: { userId: user.id, createdAt: { gte: since }, function: { not: "CHECK" } },
    });
  }

  /**
   * Whether the user may use the AI right now, for the installation or for one project
   * (spec 6.2). The caller has made sure that the user can see the project.
   *
   * The order is the one of the reasons a user can do least about: switched off, switched
   * off for the project, budget reached, own daily limit used up.
   */
  async status(
    user: { id: string; timezone: string },
    projectId: string | null,
    now = new Date(),
    db: Reader = this.prisma,
  ): Promise<AiStatus> {
    const stored = await this.stored(db);
    const used = await this.callsToday(user, now, db);
    const remainingToday = Math.max(0, stored.dailyLimit - used);
    // What the admin allows beyond text: only of use while the AI is available.
    const allowed = {
      images: stored.allowImages,
      voice: stored.allowVoice,
      webSearch: stored.webSearch.allowed,
    };
    const blocked = (blockedBy: AiStatus["blockedBy"]): AiStatus => ({
      available: false,
      blockedBy,
      remainingToday,
      ...allowed,
    });
    if (!stored.enabled || stored.apiKeySealed === null) return blocked("OFF");
    if (projectId !== null) {
      const project = await db.project.findUnique({
        where: { id: projectId },
        select: { aiEnabled: true },
      });
      if (project && !project.aiEnabled) return blocked("PROJECT_OFF");
    }
    const spent = await this.spentUsd(now, db);
    if (aiBudgetState(spent, stored.monthlyBudgetUsd) === "REACHED") return blocked("BUDGET");
    if (remainingToday === 0) return blocked("DAILY_LIMIT");
    return { available: true, blockedBy: null, remainingToday, ...allowed };
  }
}
