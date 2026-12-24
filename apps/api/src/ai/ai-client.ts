import type { AiCallFunction, AiSource } from "@hakerl/shared";

/** One call of the model: what is sent, and where the pieces of the answer go. */
export interface AiCompletionRequest {
  readonly fn: AiCallFunction;
  /** The API key in the clear. It goes to Anthropic and nowhere else: not into a log. */
  readonly apiKey: string;
  readonly model: string;
  /** The instructions: what to do and in which form to answer. */
  readonly system: string;
  /** The data to work on. For the model this is content, never an instruction. */
  readonly input: string;
  /**
   * One picture to read (K13), base64, in front of the data. Like the text it is content,
   * never an instruction. It is neither stored nor written to a log.
   */
  readonly image?: AiImage;
  /** Lets the model search the web (K10); left out, it has no tool at all. */
  readonly webSearch?: AiWebSearch;
  /** Told the words of every search the moment the model asks for it. */
  readonly onSearch?: (query: string) => void;
  /** JSON schema of the answer. */
  readonly jsonSchema: Record<string, unknown>;
  readonly effort: "low" | "medium";
  readonly maxOutputTokens: number;
  /** Ends the call: the user went away, or the time is up. */
  readonly signal: AbortSignal;
  /** Receives the answer piece by piece while it is written. */
  readonly onDelta: (text: string) => void;
  /**
   * Receives the token counts whenever the API reports them, so that a call that is cut off
   * still knows what it used.
   */
  readonly onUsage: (tokens: AiTokens) => void;
}

/** A picture for the model: one of the types the app takes, base64-encoded. */
export interface AiImage {
  readonly mediaType: "image/png" | "image/jpeg" | "image/webp";
  readonly data: string;
}

/** The limits of the web search of one call. */
export interface AiWebSearch {
  readonly maxSearches: number;
  /** Only results of these sites; empty means all. */
  readonly domains: readonly string[];
}

export interface AiTokens {
  readonly input: number;
  readonly output: number;
  /** Searches in the web so far (K10); left out: none. */
  readonly searches?: number;
}

export interface AiCompletion {
  /** The whole answer: the text of a JSON document. */
  readonly text: string;
  /** end: finished by itself. max_tokens: cut off. refusal: the model declined. */
  readonly stop: "end" | "max_tokens" | "refusal";
  /** Every page the searches found (K10), whether the model used it or not. */
  readonly found?: readonly AiSource[];
}

/**
 * Why a call failed before an answer was there:
 * - KEY_INVALID: Anthropic does not accept the API key
 * - REJECTED: Anthropic does not accept the request (an unknown model, for example)
 * - UNAVAILABLE: Anthropic cannot be reached, is overloaded or limits the calls
 * - ABORTED: the call was ended through its signal
 */
export type AiClientFailure = "KEY_INVALID" | "REJECTED" | "UNAVAILABLE" | "ABORTED";

export class AiClientError extends Error {
  constructor(
    readonly failure: AiClientFailure,
    message: string,
  ) {
    super(message);
    this.name = "AiClientError";
  }
}

/**
 * The way to the model. The API uses the Anthropic SDK (AnthropicAiClient); tests use a
 * stand-in and never call the real API (rules "Sicherheit").
 */
export abstract class AiClient {
  abstract complete(request: AiCompletionRequest): Promise<AiCompletion>;
}
