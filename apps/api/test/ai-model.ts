import type { AiStreamEvent } from "@hakerl/shared";
import type { Response, Test } from "supertest";

import { AiClient, type AiCompletion, type AiCompletionRequest } from "../src/ai/ai-client.js";

/** The stand-in for the model: remembers what it was asked and answers as the test says. */
export class FakeAiClient extends AiClient {
  readonly requests: AiCompletionRequest[] = [];
  answer: (request: AiCompletionRequest) => Promise<AiCompletion> = () =>
    Promise.reject(new Error("no answer set"));

  complete(request: AiCompletionRequest): Promise<AiCompletion> {
    this.requests.push(request);
    return this.answer(request);
  }

  /** Answers with this text in two pieces, and reports 1000 input and 500 output tokens. */
  answerWith(text: string, stop: AiCompletion["stop"] = "end"): void {
    this.answer = (request) => {
      request.onUsage({ input: 1000, output: 0 });
      const half = Math.ceil(text.length / 2);
      request.onDelta(text.slice(0, half));
      request.onDelta(text.slice(half));
      request.onUsage({ input: 1000, output: 500 });
      return Promise.resolve({ text, stop });
    };
  }
}

/** Reads the answer of a request as text, whatever its form: lines of a stream, or a refusal. */
export const asText = (request: Test): Test =>
  request.buffer(true).parse((response, done) => {
    let text = "";
    response.setEncoding("utf8");
    response.on("data", (chunk: string) => {
      text += chunk;
    });
    response.on("end", () => {
      done(null, text);
    });
  });

/** The lines of a streamed answer. */
export const streamEvents = <T>(response: Response): AiStreamEvent<T>[] =>
  (response.body as string)
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as AiStreamEvent<T>);

/** The body of a refused request. */
export const refusalOf = (response: Response) =>
  JSON.parse(response.body as string) as { code: string; message: string };

/** The data a prompt carries between its marks, as the model gets it. */
export const dataOf = (input: string): unknown => {
  const match = /^<daten>\n([\s\S]*)\n<\/daten>$/.exec(input);
  if (!match?.[1]) throw new Error("The input is not one data block");
  return JSON.parse(match[1]);
};
