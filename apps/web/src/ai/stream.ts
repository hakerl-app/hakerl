import { type AiStreamEvent, CSRF_HEADER, TAB_HEADER } from "@hakerl/shared";

import { ApiRequestError, failureOf, TAB_ID } from "@/api/client";

/**
 * Starts an AI function and reads its answer while it is written (spec 6.1). The
 * server sends one JSON document per line: pieces of the answer, then the checked result or
 * an error (AiStreamEvent).
 *
 * @param onDelta gets every piece of the answer as it arrives
 * @param onContext gets what the answer refers to, ahead of its first piece (the tasks of a
 *   day plan); most functions send none
 * @param onSearch gets the words of each search in the web (K10)
 * @param body what the function is asked with, for functions that take input of the user: a
 *   picture (Blob) is sent as it is, anything else as JSON
 * @returns the result, which the server has checked against the form of the function, and
 *   the calls the user has left today
 * @throws ApiRequestError with the code of the failure; an AbortError when `signal` ended it
 */
export async function streamAiCall(
  path: string,
  {
    signal,
    onDelta,
    onContext,
    onSearch,
    body,
  }: {
    signal: AbortSignal;
    onDelta: (text: string) => void;
    onContext?: (context: unknown) => void;
    onSearch?: (query: string) => void;
    body?: unknown;
  },
): Promise<{ result: unknown; remainingToday: number }> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        Accept: "application/x-ndjson",
        [CSRF_HEADER]: "1",
        [TAB_HEADER]: TAB_ID,
        // A picture goes as it is (K13); everything else as JSON.
        ...(body === undefined
          ? {}
          : {
              "Content-Type":
                body instanceof Blob ? body.type || "application/octet-stream" : "application/json",
            }),
      },
      ...(body === undefined ? {} : { body: body instanceof Blob ? body : JSON.stringify(body) }),
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiRequestError(0, "NETWORK", "The server cannot be reached");
  }
  // Refused at the gate, or failed before the model wrote anything: a usual failed request.
  if (!response.ok) {
    throw failureOf(response, await response.json().catch(() => undefined));
  }
  const reader = response.body?.getReader();
  if (!reader) throw new ApiRequestError(0, "UNKNOWN", "The answer cannot be read");

  const decoder = new TextDecoder();
  let pending = "";
  for (;;) {
    const { done, value } = await reader.read();
    pending += decoder.decode(value, { stream: !done });
    const lines = pending.split("\n");
    // The last piece is a line that has not ended yet.
    pending = lines.pop() ?? "";
    for (const line of done ? [...lines, pending] : lines) {
      if (line.trim() === "") continue;
      const event = JSON.parse(line) as AiStreamEvent<unknown>;
      if (event.type === "delta") onDelta(event.text);
      else if (event.type === "context") onContext?.(event.context);
      else if (event.type === "search") onSearch?.(event.query);
      else if (event.type === "result") {
        return { result: event.result, remainingToday: event.remainingToday };
      } else throw new ApiRequestError(502, event.code, "The AI call failed");
    }
    if (done) break;
  }
  // The lines ended without a result: the connection broke in the middle.
  throw new ApiRequestError(0, "NETWORK", "The answer broke off");
}
