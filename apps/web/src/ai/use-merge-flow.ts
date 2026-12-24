import type { AiMerge, AiRefine } from "@hakerl/shared";
import { createElement, useState } from "react";

import { MergeDialog, type MergePair } from "./merge";
import { useAiCall } from "./use-ai-call";

/**
 * The flow of "Zusammenführen" (K14): `start` asks the AI for the proposal at once (the drop
 * of a card or the choice in the search is the explicit wish) and opens the preview, which
 * `dialog` renders. Closing the preview while the AI writes ends the call at the server.
 */
export function useMergeFlow() {
  const call = useAiCall<AiMerge>();
  const [pair, setPair] = useState<MergePair | null>(null);
  const path = (next: MergePair) => `/ai/tasks/${next.targetId}/merge/${next.sourceId}`;
  const start = (targetId: string, sourceId: string, returnFocus?: () => HTMLElement | null) => {
    const next = { targetId, sourceId, returnFocus };
    setPair(next);
    call.start(path(next));
  };
  const dialog = pair
    ? createElement(MergeDialog, {
        key: `${pair.targetId}:${pair.sourceId}`,
        pair,
        state: call.state,
        onRetry: () => {
          call.start(path(pair));
        },
        onRefine: (refine: AiRefine | null) => {
          call.start(path(pair), refine ? { refine } : undefined);
        },
        onClose: () => {
          call.reset();
          setPair(null);
        },
      })
    : null;
  return { start, dialog };
}
