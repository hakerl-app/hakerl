import type { SidebarCounts, ViewId, ViewTask } from "@hakerl/shared";
import { useQuery } from "@tanstack/react-query";

import { api } from "@/api/client";
import { VIEWS_KEY } from "@/tasks/queries";

/** The tasks of a fixed view (B2), across all projects the user can see. */
export function useView(view: ViewId) {
  return useQuery({
    queryKey: [...VIEWS_KEY, view],
    queryFn: () => api<ViewTask[]>(`/views/${view}`),
  });
}

/** How many tasks each view and the inbox hold, for the counters in the sidebar. */
export function useViewCounts() {
  return useQuery({
    queryKey: [...VIEWS_KEY, "counts"],
    queryFn: () => api<SidebarCounts>("/views/counts"),
  });
}
