import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { streamAiCall } from "./stream";

/**
 * Where a call of an AI function stands:
 * - idle: nothing asked, or the answer was put away
 * - running: the answer is being written; `text` is what has arrived, `context` what the
 *   answer refers to when the function sends that (the tasks of a day plan), `search` the
 *   words the AI has last searched the web with (K10)
 * - done: the checked answer is there, with the context it came with
 * - failed: the call failed; nothing was changed
 */
export type AiCallState<T> =
  | { readonly status: "idle" }
  | {
      readonly status: "running";
      readonly text: string;
      readonly context?: unknown;
      readonly search?: string;
    }
  | { readonly status: "done"; readonly result: T; readonly context?: unknown }
  | { readonly status: "failed"; readonly error: unknown };

/**
 * One AI function in a view (K1 to K4): starts the call, collects the answer while it is
 * written, and ends the call at the server when the user cancels or leaves the view. The AI
 * changes nothing by itself: what happens with the answer is up to the view (K5).
 */
export function useAiCall<T>() {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AiCallState<T>>({ status: "idle" });
  const running = useRef<AbortController | null>(null);

  const end = () => {
    running.current?.abort();
    running.current = null;
  };
  useEffect(() => end, []);

  return {
    state,
    /**
     * Starts the call at this path, with `body` for a function that takes input of the user;
     * a call that is still running is ended first.
     */
    start: (path: string, body?: unknown) => {
      end();
      const call = new AbortController();
      running.current = call;
      setState({ status: "running", text: "" });
      const mine = () => running.current === call;
      streamAiCall(path, {
        signal: call.signal,
        ...(body === undefined ? {} : { body }),
        onDelta: (text) => {
          if (!mine()) return;
          setState((current) =>
            current.status === "running" ? { ...current, text: current.text + text } : current,
          );
        },
        onContext: (context) => {
          if (!mine()) return;
          setState((current) => (current.status === "running" ? { ...current, context } : current));
        },
        onSearch: (search) => {
          if (!mine()) return;
          setState((current) => (current.status === "running" ? { ...current, search } : current));
        },
      })
        .then(
          ({ result }) => {
            // The server has checked the answer against the form of the function.
            if (!mine()) return;
            setState((current) => ({
              status: "done",
              result: result as T,
              ...(current.status === "running" && current.context !== undefined
                ? { context: current.context }
                : {}),
            }));
          },
          (error: unknown) => {
            if (mine()) setState({ status: "failed", error });
          },
        )
        .finally(() => {
          // The call counted against today's calls and the budget.
          void queryClient.invalidateQueries({ queryKey: ["ai", "status"] });
        });
    },
    /** Ends a running call, or puts the answer away. */
    reset: () => {
      end();
      setState({ status: "idle" });
    },
  };
}
