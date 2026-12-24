import type { AiStreamEvent, ApiErrorCode } from "@hakerl/shared";
import { HttpException } from "@nestjs/common";
import type { Response } from "express";

/**
 * Sends the answer of an AI call to the browser while it is written: one JSON document per
 * line (see AiStreamEvent). Nothing is sent before the first piece of the answer: a call
 * that is refused at the gate, or fails before the model wrote anything, is answered like
 * any other failed request, with its status and code. Once the answer has begun, a failure
 * is the last line.
 *
 * @param work gets the signal that ends the call when the browser goes away, the place to
 *   put the pieces of the answer, and a place for what the answer refers to (the context):
 *   that is sent ahead of the first piece, not before. The last place takes the words of a
 *   search in the web (K10), which are sent at once
 */
export async function streamAi(
  response: Response,
  work: (
    signal: AbortSignal,
    onDelta: (text: string) => void,
    onContext: (context: unknown) => void,
    onSearch: (query: string) => void,
  ) => Promise<{ result: unknown; remainingToday: number }>,
): Promise<void> {
  const gone = new AbortController();
  response.on("close", () => {
    if (!response.writableFinished) gone.abort();
  });
  const write = (event: AiStreamEvent<unknown>) => {
    if (!response.headersSent) {
      response.status(200).set({
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store",
        // nginx passes every line on at once instead of collecting the answer.
        "X-Accel-Buffering": "no",
      });
    }
    response.write(`${JSON.stringify(event)}\n`);
  };
  // What the answer refers to waits here until the answer begins.
  let context: { readonly value: unknown } | null = null;
  const begin = () => {
    if (context) write({ type: "context", context: context.value });
    context = null;
  };
  try {
    const done = await work(
      gone.signal,
      (text) => {
        if (gone.signal.aborted) return;
        begin();
        write({ type: "delta", text });
      },
      (value) => {
        context = { value };
      },
      (query) => {
        if (gone.signal.aborted) return;
        begin();
        write({ type: "search", query });
      },
    );
    write({ type: "result", ...done });
    response.end();
  } catch (error) {
    // Nobody is listening any more.
    if (gone.signal.aborted) {
      response.end();
      return;
    }
    // Before the first line: the usual way of a failed request.
    if (!response.headersSent) throw error;
    write({ type: "error", code: codeOf(error) });
    response.end();
  }
}

function codeOf(error: unknown): ApiErrorCode {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    if (typeof body === "object" && "code" in body && typeof body.code === "string") {
      return body.code as ApiErrorCode;
    }
  }
  return "AI_UNAVAILABLE";
}
