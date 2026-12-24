import {
  type AiRefine,
  type AiBlock,
  type AiFunction,
  type AiModelPrice,
  type AiSource,
  type AiWebSearchSettings,
  aiCostUsd,
  aiSearchCostUsd,
  type ApiErrorCode,
  languageOf,
} from "@hakerl/shared";
import { Injectable, Logger } from "@nestjs/common";
import type { z } from "zod";

import { ApiError } from "../common/api-error.js";
import { PrismaService } from "../database/prisma.service.js";
import type { AiOutcome } from "../generated/prisma/client.js";
import { AiBudgetService } from "./ai-budget.service.js";
import { AiClient, AiClientError, type AiImage, type AiTokens } from "./ai-client.js";
import { AiSettingsService } from "./ai-settings.service.js";
import { dataBlock, ENGLISH_RULE, fitTexts, REFINE_RULE, textBudget } from "./prompts/rules.js";

/** One use of an AI function by a user. */
export interface AiRun<T> {
  readonly fn: AiFunction;
  readonly user: { readonly id: string; readonly timezone: string; readonly language: string };
  /** The project of the task the call is about; null for a call outside any project. */
  readonly projectId: string | null;
  readonly system: string;
  /** Builds the data for the model, cut to the limit of the settings. */
  readonly input: (maxChars: number) => string;
  /** One picture to read (K13); never stored, never in the log. */
  readonly image?: AiImage;
  /** "Nachschärfen" (K9): a wish and the earlier suggestion; never stored, never in the log. */
  readonly refine?: AiRefine | undefined;
  /** Lets the model search the web (K10); refused while the admin does not allow it. */
  readonly web?: boolean;
  /** Told the words of every search in the web. */
  readonly onSearch?: ((query: string) => void) | undefined;
  /** Checks the answer: what does not fit is refused, whatever the model wrote. */
  readonly answer: z.ZodType<T>;
  readonly jsonSchema: Record<string, unknown>;
  readonly effort: "low" | "medium";
  readonly maxOutputTokens: number;
  readonly timeoutMs: number;
  /** Aborted when the user goes away. */
  readonly signal: AbortSignal;
  readonly onDelta: (text: string) => void;
}

/**
 * The data for the model, with the wish of "Nachschärfen" (K9) after it when there is one.
 * Both blocks together keep the limit of the settings, measured as they are sent: the block
 * of the wish gets at most half of it, the data of the call the rest. An earlier suggestion
 * that does not fit goes as its text, cut at the end; the wish is cut only when it alone is
 * too long.
 */
export function withRefine(
  run: Pick<AiRun<unknown>, "input" | "refine">,
  maxChars: number,
): string {
  if (!run.refine) return run.input(maxChars);
  const { wish, previous } = run.refine;
  const half = Math.floor(maxChars / 2);
  const frame = (wunsch: string, bisherigerVorschlag: unknown) =>
    dataBlock({ nachschaerfen: { wunsch, bisherigerVorschlag } });
  // First the wish, whole when it fits; then the earlier suggestion in the room that is left.
  const wishWith = (budget: number) => fitTexts([wish], budget)[0] ?? "";
  const wunsch = wishWith(textBudget((budget) => frame(wishWith(budget), "").length, half));
  const earlier = JSON.stringify(previous);
  const block = (budget: number) => {
    const cut = fitTexts([earlier], budget)[0] ?? "";
    return frame(wunsch, cut === earlier ? previous : cut);
  };
  const refine = block(textBudget((budget) => block(budget).length, half));
  return `${run.input(Math.max(0, maxChars - refine.length - 1))}\n${refine}`;
}

/** Why the AI cannot be used, as the answer to the request. */
const BLOCKED: Record<AiBlock, readonly [number, ApiErrorCode, string]> = {
  OFF: [403, "AI_OFF", "The AI is switched off"],
  PROJECT_OFF: [403, "AI_PROJECT_OFF", "The AI is switched off for this project"],
  BUDGET: [409, "AI_BUDGET_REACHED", "The monthly AI budget is reached"],
  DAILY_LIMIT: [429, "AI_DAILY_LIMIT", "The daily limit of AI calls is used up"],
};

/**
 * Characters of German text per token, rounded down: for estimating what a call wrote that
 * was cut off before the API reported its tokens.
 */
const CHARS_PER_TOKEN = 3;

/**
 * Runs AI calls (spec 6.2). Every call passes the same gate and leaves the same
 * trace, whichever function it serves:
 *
 * 1. Gate: the AI is on, has a key and is allowed for the project; the monthly budget is not
 *    reached; the user has calls left today and is not calling too fast.
 * 2. The call is written to the log before it starts, so that it counts against the limits
 *    at once, also when it fails or is cut off.
 * 3. Model, price and limits come from the settings. The key is decrypted for this call only.
 * 4. The answer has to be JSON of the expected form; anything else is a failure, and the
 *    data of the app stays as it was.
 * 5. Tokens and cost are written to the log: never the content.
 * 6. When the month crosses 80 % or 100 % of the budget, the admins are told, once each.
 */
@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly client: AiClient,
    private readonly budget: AiBudgetService,
  ) {}

  /**
   * @returns the checked answer, the calls the user has left today, and the pages that the
   *   searches of this call found when it was allowed to search the web (K10)
   * @throws ApiError with an AI_… code when the call is not allowed or fails
   */
  async run<T>(
    run: AiRun<T>,
  ): Promise<{ result: T; remainingToday: number; found?: readonly AiSource[] }> {
    const { callId, model, price, maxChars, remainingToday, webSearch } = await this.begin(run);
    let used: AiTokens = { input: 0, output: 0 };
    let searches = 0;
    let outcome: AiOutcome = "ERROR";
    // The characters of the answer so far, for a call that ends before its final count.
    let written = 0;
    const timeout = AbortSignal.timeout(run.timeoutMs);
    try {
      const apiKey = await this.settings.apiKey();
      if (apiKey === null) throw new ApiError(...BLOCKED.OFF);
      const completion = await this.client.complete({
        fn: run.fn,
        apiKey,
        model,
        // A wish (K9) comes as a second data block, inside the same limit of characters.
        system: [
          run.system,
          ...(languageOf(run.user.language) === "en" ? [ENGLISH_RULE] : []),
          ...(run.refine ? [REFINE_RULE] : []),
        ].join("\n"),
        input: withRefine(run, maxChars),
        ...(run.image ? { image: run.image } : {}),
        ...(webSearch
          ? {
              webSearch: { maxSearches: webSearch.maxSearches, domains: webSearch.domains },
              onSearch: (query: string) => run.onSearch?.(query),
            }
          : {}),
        jsonSchema: run.jsonSchema,
        effort: run.effort,
        maxOutputTokens: run.maxOutputTokens,
        signal: AbortSignal.any([run.signal, timeout]),
        onDelta: (text) => {
          written += text.length;
          run.onDelta(text);
        },
        onUsage: (tokens) => {
          used = tokens;
          searches = Math.max(searches, tokens.searches ?? 0);
        },
      });
      if (completion.stop === "refusal") {
        outcome = "REFUSED";
        throw new ApiError(422, "AI_REFUSED", "The model declined the request");
      }
      const result = parseAnswer(completion.text, run.answer);
      if (result === undefined) {
        outcome = "INVALID";
        throw new ApiError(502, "AI_INVALID_ANSWER", "The answer of the model has not the form");
      }
      outcome = "OK";
      return {
        result,
        remainingToday,
        ...(webSearch ? { found: completion.found ?? [] } : {}),
      };
    } catch (error) {
      if (!(error instanceof AiClientError)) throw error;
      // Who ended the call decides how it is filed: the user, or the clock.
      if (run.signal.aborted) {
        outcome = "CANCELLED";
        throw new ApiError(499, "AI_TIMEOUT", "The call was ended by the user");
      }
      if (timeout.aborted) {
        outcome = "TIMEOUT";
        throw new ApiError(504, "AI_TIMEOUT", "The model took too long");
      }
      // Never the key, never the content: the kind of failure and the model are enough.
      this.logger.warn(`AI call failed (${error.failure}) with model ${model}: ${error.message}`);
      if (error.failure === "KEY_INVALID") {
        throw new ApiError(502, "AI_KEY_INVALID", "Anthropic does not accept the API key");
      }
      if (error.failure === "REJECTED") {
        // Not switched on in the console, a model that cannot search, or a site it refuses.
        if (webSearch) {
          throw new ApiError(502, "AI_WEB_REJECTED", "Anthropic does not accept the web search");
        }
        throw new ApiError(502, "AI_MODEL_REJECTED", "Anthropic does not accept the request");
      }
      throw new ApiError(503, "AI_UNAVAILABLE", "The AI cannot be reached right now");
    } finally {
      // The API reports the output tokens with the end of the answer. A call that was cut
      // off before that (cancelled, out of time, connection lost) is billed all the same:
      // then the tokens are estimated from what was written, on the careful side.
      const cutOff = outcome === "CANCELLED" || outcome === "TIMEOUT" || outcome === "ERROR";
      const output = cutOff
        ? Math.max(used.output, Math.ceil(written / CHARS_PER_TOKEN))
        : used.output;
      const pricePerSearch = webSearch?.pricePerThousandUsd ?? 0;
      await this.finish(callId, {
        inputTokens: used.input,
        outputTokens: output,
        webSearches: searches,
        costUsd:
          aiCostUsd({ input: used.input, output }, price) +
          aiSearchCostUsd(searches, pricePerSearch),
        outcome,
      });
    }
  }

  /** The gate, and the entry in the log that makes the call count from now on. */
  private begin(run: AiRun<unknown>): Promise<{
    callId: string;
    model: string;
    price: AiModelPrice;
    maxChars: number;
    remainingToday: number;
    webSearch: AiWebSearchSettings | null;
  }> {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      // One call of a user after the other through the gate: two at the same moment must not
      // both take the last call of the day.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hakerl:ai:${run.user.id}`}))`;
      // Every read of the gate goes through this transaction: it holds a connection while
      // it waits for the lock, and must not need a second one of the pool to go on.
      const status = await this.settings.status(run.user, run.projectId, now, tx);
      if (status.blockedBy !== null) {
        throw new ApiError(...BLOCKED[status.blockedBy]);
      }
      const stored = await this.settings.stored(tx);
      const webSearch = run.web ? stored.webSearch : null;
      if (webSearch && !webSearch.allowed) {
        throw new ApiError(403, "AI_WEB_OFF", "The web search is switched off");
      }
      // What the searches of this call can cost is known before it starts: it has to fit into
      // the budget, and it counts from now on, until the real number is known.
      const reserved = webSearch
        ? aiSearchCostUsd(webSearch.maxSearches, webSearch.pricePerThousandUsd)
        : 0;
      if (
        webSearch &&
        (await this.settings.spentUsd(now, tx)) + reserved > stored.monthlyBudgetUsd
      ) {
        throw new ApiError(...BLOCKED.BUDGET);
      }
      const lately = await tx.aiCall.count({
        where: {
          userId: run.user.id,
          createdAt: { gte: new Date(now.getTime() - 60_000) },
          function: { not: "CHECK" },
        },
      });
      if (lately >= stored.perMinuteLimit) {
        throw new ApiError(429, "AI_RATE_LIMITED", "Too many AI calls within a minute");
      }
      const model = stored.models[run.fn];
      const price = stored.prices[model];
      if (!price) throw new ApiError(409, "AI_PRICE_MISSING", "The model in use has no price");
      const call = await tx.aiCall.create({
        data: {
          userId: run.user.id,
          function: run.fn,
          model,
          inputTokens: 0,
          outputTokens: 0,
          costUsd: reserved,
          // Stays like this only when the server stops in the middle of the call.
          outcome: "ERROR",
          projectId: run.projectId,
        },
        select: { id: true },
      });
      return {
        callId: call.id,
        model,
        price,
        maxChars: stored.maxInputChars,
        remainingToday: status.remainingToday - 1,
        webSearch,
      };
    });
  }

  /** Completes the entry in the log, and tells the admins when the budget runs out. */
  private async finish(
    callId: string,
    data: {
      inputTokens: number;
      outputTokens: number;
      webSearches: number;
      costUsd: number;
      outcome: AiOutcome;
    },
  ): Promise<void> {
    try {
      const call = await this.prisma.aiCall.update({
        where: { id: callId },
        data,
        select: { createdAt: true },
      });
      await this.budget.tell(call.createdAt);
    } catch (error) {
      // The answer to the user must not fail over the bookkeeping.
      this.logger.error(
        `AI call ${callId} could not be completed in the log`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}

/** The answer as data of the expected form, or undefined when it is anything else. */
function parseAnswer<T>(text: string, schema: z.ZodType<T>): T | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
