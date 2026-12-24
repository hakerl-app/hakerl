import {
  type AiCheck,
  type AiCheckState,
  type AiModelPrice,
  aiCostUsd,
  aiSearchCostUsd,
  type AiWebSearchSettings,
} from "@hakerl/shared";
import { Injectable, Logger } from "@nestjs/common";

import { type AuditBy, recordAudit } from "../audit/audit-entry.js";
import { ApiError } from "../common/api-error.js";
import { CheckLimit } from "../common/check-limit.js";
import { PrismaService } from "../database/prisma.service.js";
import type { AiOutcome } from "../generated/prisma/client.js";
import { AiBudgetService } from "./ai-budget.service.js";
import { AiClient, AiClientError, type AiTokens } from "./ai-client.js";
import { AiSettingsService } from "./ai-settings.service.js";

/** How long one model may take to answer. */
const TIMEOUT_MS = 45_000;
/** Room for the few words of the answer, with some thought before it. */
const MAX_OUTPUT_TOKENS = 1000;

const ANSWER_SCHEMA = {
  type: "object",
  properties: { ok: { type: "boolean" } },
  required: ["ok"],
  additionalProperties: false,
};

/** What each outcome is called in the log of calls. */
const OUTCOMES: Record<AiCheckState, AiOutcome> = {
  OK: "OK",
  KEY_INVALID: "ERROR",
  REJECTED: "ERROR",
  UNAVAILABLE: "ERROR",
  TIMEOUT: "TIMEOUT",
};

/**
 * "Verbindung prüfen" for the AI (I12): one smallest call for every model in use, and one with
 * a search where the web search is allowed. It works while the AI is still switched off, so
 * that an admin can check before anybody uses it. Nothing of the app is sent along. The calls
 * are in the log and count to the budget, but not to the daily limit of the admin.
 */
@Injectable()
export class AiCheckService {
  private readonly logger = new Logger(AiCheckService.name);
  private readonly limit = new CheckLimit();

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly client: AiClient,
    private readonly budget: AiBudgetService,
  ) {}

  async run(by: AuditBy & { readonly actorId: string }): Promise<AiCheck> {
    this.limit.take(by.actorId);
    const apiKey = await this.settings.apiKey();
    if (apiKey === null) throw new ApiError(409, "AI_KEY_MISSING", "No API key is stored");
    const stored = await this.settings.stored();
    if ((await this.settings.spentUsd(new Date())) >= stored.monthlyBudgetUsd) {
      throw new ApiError(409, "AI_BUDGET_REACHED", "The monthly AI budget is reached");
    }
    const call = async (model: string, web: AiWebSearchSettings | null) => {
      const price = stored.prices[model];
      if (!price) throw new ApiError(409, "AI_PRICE_MISSING", "The model in use has no price");
      return this.ask({ userId: by.actorId, apiKey, model, price, web });
    };
    const names = [...new Set(Object.values(stored.models))].sort();
    const web = stored.webSearch.allowed ? stored.webSearch : null;
    // The search goes with the model that searches most: the one for working out tasks.
    const [models, search] = await Promise.all([
      Promise.all(names.map(async (model) => ({ model, ...(await call(model, null)) }))),
      web ? call(stored.models.ELABORATE, web) : null,
    ]);
    const all = [...models, ...(search ? [search] : [])];
    await recordAudit(this.prisma, {
      kind: "CONNECTION_CHECKED",
      actorId: by.actorId,
      client: by.client,
      details: { area: "ai", ok: all.every(({ state }) => state === "OK") },
    });
    await this.budget.tell();
    return {
      models: models.map(({ model, state }) => ({ model, state })),
      webSearch: search?.state ?? null,
      costUsd: all.reduce((sum, { costUsd }) => sum + costUsd, 0),
    };
  }

  private async ask(call: {
    userId: string;
    apiKey: string;
    model: string;
    price: AiModelPrice;
    web: AiWebSearchSettings | null;
  }): Promise<{ state: AiCheckState; costUsd: number }> {
    const { model, web } = call;
    const row = await this.prisma.aiCall.create({
      data: {
        userId: call.userId,
        function: "CHECK",
        model,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: web ? aiSearchCostUsd(1, web.pricePerThousandUsd) : 0,
        // Stays like this only when the server stops in the middle of the call.
        outcome: "ERROR",
      },
      select: { id: true },
    });
    let used: AiTokens = { input: 0, output: 0 };
    let state: AiCheckState = "OK";
    try {
      // Any answer will do, also one that was cut off: the way to the model is what counts.
      await this.client.complete({
        fn: "CHECK",
        apiKey: call.apiKey,
        model,
        system: web
          ? 'Dies ist ein Verbindungstest. Suche genau einmal im Web und antworte danach mit {"ok": true}.'
          : 'Dies ist ein Verbindungstest. Antworte mit {"ok": true}.',
        input: web ? "Suche: aktuelles Datum" : "Test",
        ...(web ? { webSearch: { maxSearches: 1, domains: web.domains } } : {}),
        jsonSchema: ANSWER_SCHEMA,
        effort: "low",
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        onDelta: () => undefined,
        onUsage: (tokens) => {
          used = tokens;
        },
      });
    } catch (error) {
      if (!(error instanceof AiClientError)) throw error;
      state = error.failure === "ABORTED" ? "TIMEOUT" : error.failure;
      // The kind of failure and the model, never the key.
      this.logger.warn(`Check of the AI: ${state} with model ${model}: ${error.message}`);
    }
    const searches = used.searches ?? 0;
    const costUsd =
      aiCostUsd({ input: used.input, output: used.output }, call.price) +
      (web ? aiSearchCostUsd(searches, web.pricePerThousandUsd) : 0);
    await this.prisma.aiCall.update({
      where: { id: row.id },
      data: {
        inputTokens: used.input,
        outputTokens: used.output,
        webSearches: searches,
        costUsd,
        outcome: OUTCOMES[state],
      },
    });
    return { state, costUsd };
  }
}
