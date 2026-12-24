import type { BulkChange, BulkResult, BulkTaskState } from "@hakerl/shared";
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";

/** Everything a change of many tasks can touch: boards, views, archive, trash and tasks. */
function refreshAll(queryClient: QueryClient) {
  return Promise.all(
    [["board"], ["views"], ["archive"], ["trash"], ["task"]].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );
}

/** Writes tasks back to the states a change answered with: "Rückgängig" (G4, V52). */
export function restoreTasks(queryClient: QueryClient, states: readonly BulkTaskState[]) {
  return api<BulkResult>("/tasks/bulk", { method: "POST", body: { restore: states } }).finally(() =>
    refreshAll(queryClient),
  );
}

/** Puts tasks into the trash at once, all or none: "Rückgängig" after pasting lines (B8). */
export function trashTasks(queryClient: QueryClient, taskIds: readonly string[]) {
  return api<BulkResult>("/tasks/bulk", {
    method: "POST",
    body: { taskIds, change: { kind: "trash" } },
  }).finally(() => refreshAll(queryClient));
}

/** One change for many tasks (G4). The answer holds them as they were before. */
export function useBulkChange() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskIds, change }: { taskIds: readonly string[]; change: BulkChange }) =>
      api<BulkResult>("/tasks/bulk", { method: "POST", body: { taskIds, change } }),
    onSettled: () => refreshAll(queryClient),
  });
}
