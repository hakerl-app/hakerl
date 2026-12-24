import Anthropic from "@anthropic-ai/sdk";
import type { AiSource } from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import {
  AiClient,
  AiClientError,
  type AiCompletion,
  type AiCompletionRequest,
} from "./ai-client.js";

/**
 * How often an answer that Anthropic paused in the middle of its searches is taken up again.
 * More than this never happens with the few searches a call may do.
 */
const CONTINUATIONS_MAX = 4;

/**
 * Calls Claude through the official Anthropic SDK (spec 6.2: only from the server).
 *
 * The answer is asked for as JSON after a fixed schema and is streamed, so that the user sees
 * it build up. The model gets the text and gives back a suggestion; the only tool it can have
 * is the web search of Anthropic (K10), and only when the call asks for it. The search runs at
 * Anthropic: this server never opens a page itself.
 * Failures become AiClientError; their messages never hold the key or the content.
 */
@Injectable()
export class AnthropicAiClient extends AiClient {
  async complete(request: AiCompletionRequest): Promise<AiCompletion> {
    // One retry by the SDK for what is worth retrying (connection, 429, 5xx).
    const client = this.connect(request.apiKey);
    const web = request.webSearch;
    const found: AiSource[] = [];
    // What the parts of a paused answer used before the one that is running.
    let before = { input: 0, output: 0, searches: 0 };
    const messages: Anthropic.MessageParam[] = [
      {
        role: "user",
        // A picture goes in front of the data that belongs to it (K13).
        content: request.image
          ? [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: request.image.mediaType,
                  data: request.image.data,
                },
              },
              { type: "text", text: request.input },
            ]
          : request.input,
      },
    ];
    // Around the searches the model may write a few words; only the JSON is the answer.
    const preview = web ? jsonOnly(request.onDelta) : null;
    try {
      for (let part = 0; ; part += 1) {
        const stream = client.messages.stream(
          {
            model: request.model,
            max_tokens: request.maxOutputTokens,
            system: request.system,
            messages,
            output_config: {
              effort: request.effort,
              format: { type: "json_schema", schema: request.jsonSchema },
            },
            ...(web
              ? {
                  tools: [
                    {
                      // The version every model of the price list knows, not only the newest.
                      type: "web_search_20250305" as const,
                      name: "web_search" as const,
                      max_uses: Math.max(1, web.maxSearches - before.searches),
                      ...(web.domains.length > 0 ? { allowed_domains: [...web.domains] } : {}),
                    },
                  ],
                }
              : {}),
          },
          { signal: request.signal },
        );
        // Token counts as they are reported: the input at the start, the rest as it grows. A
        // search makes the input grow as well: what was found is read by the model.
        let used = { input: 0, output: 0, searches: 0 };
        const report = (now: Partial<typeof used>) => {
          used = { ...used, ...now };
          request.onUsage({
            input: before.input + used.input,
            output: before.output + used.output,
            ...(web ? { searches: before.searches + used.searches } : {}),
          });
        };
        stream.on("streamEvent", (event, snapshot) => {
          if (event.type === "message_start" || event.type === "message_delta") {
            const { usage } = snapshot;
            report({
              input: inputOf(usage),
              output: usage.output_tokens,
              searches: Math.max(used.searches, usage.server_tool_use?.web_search_requests ?? 0),
            });
          } else if (event.type === "content_block_start" && event.content_block.type === "text") {
            preview?.begin();
          } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            if (preview) preview.add(event.delta.text);
            else request.onDelta(event.delta.text);
          }
        });
        stream.on("contentBlock", (block) => {
          if (block.type === "server_tool_use" && block.name === "web_search") {
            const query = queryOf(block.input);
            if (query !== "") request.onSearch?.(query);
          } else if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
            // A search that failed is an object with an error; the model goes on without it,
            // and it costs nothing.
            found.push(...block.content.map((page) => ({ title: page.title, url: page.url })));
            report({ searches: used.searches + 1 });
          }
        });
        const message = await stream.finalMessage();
        report({
          input: inputOf(message.usage),
          output: message.usage.output_tokens,
          // The count that is billed, when the API gives it.
          searches: message.usage.server_tool_use?.web_search_requests ?? used.searches,
        });
        before = {
          input: before.input + used.input,
          output: before.output + used.output,
          searches: before.searches + used.searches,
        };
        if (message.stop_reason === "pause_turn" && part < CONTINUATIONS_MAX) {
          // Sent back as it came, the model goes on where it stopped.
          messages.push({ role: "assistant", content: message.content });
          continue;
        }
        return {
          text: web ? lastJson(message.content) : textOf(message.content),
          stop:
            message.stop_reason === "refusal"
              ? "refusal"
              : message.stop_reason === "max_tokens" ||
                  message.stop_reason === "model_context_window_exceeded"
                ? "max_tokens"
                : "end",
          ...(web ? { found } : {}),
        };
      }
    } catch (error) {
      throw toClientError(error);
    }
  }

  /** The SDK for one call. A test puts its own transport in here. */
  protected connect(apiKey: string): Anthropic {
    return new Anthropic({ apiKey, maxRetries: 1 });
  }
}

const inputOf = (usage: Anthropic.Usage) =>
  usage.input_tokens +
  (usage.cache_creation_input_tokens ?? 0) +
  (usage.cache_read_input_tokens ?? 0);

const textOf = (content: readonly Anthropic.ContentBlock[]) =>
  content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");

/** The words of a search, as the model wrote them. */
function queryOf(input: unknown): string {
  if (typeof input !== "object" || input === null || !("query" in input)) return "";
  return typeof input.query === "string" ? input.query.trim().slice(0, 300) : "";
}

const startsJson = (text: string) => text.trimStart().startsWith("{");

/** The answer after searches: the text from the last block on that begins a JSON document. */
function lastJson(content: readonly Anthropic.ContentBlock[]): string {
  const start = content.findLastIndex((block) => block.type === "text" && startsJson(block.text));
  return textOf(start === -1 ? content : content.slice(start));
}

/** Passes on the first text block that is JSON, and nothing of the words around it. */
function jsonOnly(onDelta: (text: string) => void) {
  let waiting: string | null = "";
  let passing = false;
  let passed = false;
  return {
    begin: () => {
      passing = false;
      waiting = passed ? null : "";
    },
    add: (text: string) => {
      if (passing) onDelta(text);
      if (passing || waiting === null) return;
      waiting += text;
      if (waiting.trim() === "") return;
      if (startsJson(waiting)) {
        passing = true;
        passed = true;
        onDelta(waiting);
      }
      waiting = null;
    },
  };
}

/** The failure in the app's own words; anything unknown is passed on as it is. */
function toClientError(error: unknown): unknown {
  if (error instanceof Anthropic.APIUserAbortError) {
    return new AiClientError("ABORTED", "The call was ended");
  }
  if (
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError
  ) {
    return new AiClientError("KEY_INVALID", "Anthropic does not accept the API key");
  }
  if (
    error instanceof Anthropic.BadRequestError ||
    error instanceof Anthropic.NotFoundError ||
    error instanceof Anthropic.UnprocessableEntityError
  ) {
    // The status only: the message of the API could quote what was sent.
    return new AiClientError(
      "REJECTED",
      `Anthropic does not accept the request (status ${String(error.status)})`,
    );
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new AiClientError("UNAVAILABLE", "Anthropic cannot be reached");
  }
  if (error instanceof Anthropic.APIError) {
    return new AiClientError(
      "UNAVAILABLE",
      `Anthropic answered with status ${String(error.status)}`,
    );
  }
  return error;
}
