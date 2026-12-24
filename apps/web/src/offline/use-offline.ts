import { useSyncExternalStore } from "react";

import type { OfflineSnapshot } from "./layer";
import { offlineState } from "./offline";

/** How the connection stands and what waits to be sent (H2). */
export function useOffline(): OfflineSnapshot & { readonly active: boolean } {
  const snapshot = useSyncExternalStore(offlineState.subscribe, offlineState.snapshot);
  const active = useSyncExternalStore(offlineState.subscribe, () => offlineState.layer() !== null);
  return { ...snapshot, active };
}

/** Whether something of this task still waits to be sent. */
export function useUnsent(taskId: string): boolean {
  return useSyncExternalStore(offlineState.subscribe, () =>
    offlineState
      .snapshot()
      .entries.some(
        (entry) => !entry.problem && (entry.kind === "create" ? entry.id : entry.taskId) === taskId,
      ),
  );
}
