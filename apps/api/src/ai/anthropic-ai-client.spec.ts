import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";

import type { AiCompletionRequest, AiTokens } from "./ai-client.js";
import { AnthropicAiClient } from "./anthropic-ai-client.js";

// The way the SDK is used, against answers played by the test: nothing is ever sent.

type Event = { type: string } & Record<string, unknown>;

/** The real client with a transport that plays these streams, one after the other. */
class PlayedClient extends AnthropicAiClient {
  readonly bodies: Record<string, unknown>[] = [];
  constructor(private readonly streams: Event[][]) {
    super();
  }
  protected override connect(): Anthropic {
    return new Anthropic({
      apiKey: "sk-test",
      maxRetries: 0,
      fetch: (_url, init) => {
        this.bodies.push(JSON.parse(init?.body as string) as Record<string, unknown>);
        const events = this.streams.shift() ?? [];
        const text = events
          .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
          .join("");
        return Promise.resolve(
          new Response(text, { headers: { "content-type": "text/event-stream" } }),
        );
      },
    });
  }
}

const start = (input: number): Event => ({
  type: "message_start",
  message: {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "test",
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: input, output_tokens: 1 },
  },
});
const end = (stop: string, usage: object): Event[] => [
  { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage },
  { type: "message_stop" },
];
const text = (index: number, ...pieces: string[]): Event[] => [
  { type: "content_block_start", index, content_block: { type: "text", text: "" } },
  ...pieces.map((piece) => ({
    type: "content_block_delta",
    index,
    delta: { type: "text_delta", text: piece },
  })),
  { type: "content_block_stop", index },
];
const search = (index: number, query: string, content: unknown): Event[] => [
  {
    type: "content_block_start",
    index,
    content_block: {
      type: "server_tool_use",
      id: `srv_${String(index)}`,
      name: "web_search",
      input: {},
    },
  },
  {
    type: "content_block_delta",
    index,
    delta: { type: "input_json_delta", partial_json: JSON.stringify({ query }) },
  },
  { type: "content_block_stop", index },
  {
    type: "content_block_start",
    index: index + 1,
    content_block: { type: "web_search_tool_result", tool_use_id: `srv_${String(index)}`, content },
  },
  { type: "content_block_stop", index: index + 1 },
];
const page = (name: string) => ({
  type: "web_search_result",
  title: name,
  url: `https://example.com/${name}`,
  encrypted_content: "x",
  page_age: null,
});

function call(client: AnthropicAiClient, more: Partial<AiCompletionRequest> = {}) {
  const deltas: string[] = [];
  const usage: AiTokens[] = [];
  const queries: string[] = [];
  const result = client.complete({
    fn: "ELABORATE",
    apiKey: "sk-test",
    model: "test",
    system: "Regeln",
    input: "Daten",
    jsonSchema: { type: "object" },
    effort: "medium",
    maxOutputTokens: 100,
    signal: new AbortController().signal,
    onDelta: (piece) => deltas.push(piece),
    onUsage: (tokens) => usage.push(tokens),
    onSearch: (query) => queries.push(query),
    ...more,
  });
  return { result, deltas, usage, queries };
}

describe("AnthropicAiClient", () => {
  it("has no tool unless the call asks for the web search", async () => {
    const client = new PlayedClient([
      [start(10), ...text(0, '{"a":', "1}"), ...end("end_turn", { output_tokens: 7 })],
    ]);
    const { result, deltas, usage } = call(client);
    expect(await result).toEqual({ text: '{"a":1}', stop: "end" });
    expect(client.bodies[0]).not.toHaveProperty("tools");
    expect(deltas).toEqual(['{"a":', "1}"]);
    expect(usage.at(-1)).toEqual({ input: 10, output: 7 });
  });

  it("searches (K10): passes on the words, the pages found, and only the JSON of the answer", async () => {
    const client = new PlayedClient([
      [
        start(10),
        ...text(0, "Ich sehe ", "nach."),
        ...search(1, "Controller Umzug", [page("a"), page("b")]),
        ...search(3, "zu viel", {
          type: "web_search_tool_result_error",
          error_code: "max_uses_exceeded",
        }),
        ...text(5, "\n", '{"a":', "1}"),
        ...end("end_turn", {
          input_tokens: 900,
          output_tokens: 70,
          server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 },
        }),
      ],
    ]);
    const { result, deltas, usage, queries } = call(client, {
      webSearch: { maxSearches: 3, domains: ["example.com"] },
    });
    expect(await result).toEqual({
      text: '\n{"a":1}',
      stop: "end",
      found: [
        { title: "a", url: "https://example.com/a" },
        { title: "b", url: "https://example.com/b" },
      ],
    });
    expect(client.bodies[0]?.["tools"]).toEqual([
      {
        type: "web_search_20250305",
        name: "web_search",
        max_uses: 3,
        allowed_domains: ["example.com"],
      },
    ]);
    expect(queries).toEqual(["Controller Umzug", "zu viel"]);
    expect(deltas.join("")).toBe('\n{"a":1}');
    expect(usage.at(-1)).toEqual({ input: 900, output: 70, searches: 1 });
  });

  it("takes up a paused answer, with what is left of the searches, and adds up the use", async () => {
    const client = new PlayedClient([
      [
        start(10),
        ...search(0, "eins", [page("a")]),
        ...end("pause_turn", { input_tokens: 100, output_tokens: 5 }),
      ],
      [
        start(200),
        ...search(0, "zwei", [page("b")]),
        ...text(2, '{"a":2}'),
        ...end("end_turn", { input_tokens: 300, output_tokens: 20 }),
      ],
    ]);
    const { result, usage } = call(client, { webSearch: { maxSearches: 3, domains: [] } });
    expect(await result).toMatchObject({
      text: '{"a":2}',
      found: [{ title: "a" }, { title: "b" }],
    });
    const second = client.bodies[1] as { messages: { role: string }[]; tools: object[] };
    expect(second.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(second.tools).toEqual([
      { type: "web_search_20250305", name: "web_search", max_uses: 2 },
    ]);
    expect(usage.at(-1)).toEqual({ input: 400, output: 25, searches: 2 });
  });
});
