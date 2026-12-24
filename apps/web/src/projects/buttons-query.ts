import type { ProjectButtonInfo } from "@hakerl/shared";
import { useQuery } from "@tanstack/react-query";

import { api } from "@/api/client";

/** The buttons of a project (E4); "project" events of the live connection load them anew. */
export const buttonsKey = (projectId: string) => ["project", projectId, "buttons"] as const;

export function useProjectButtons(projectId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: buttonsKey(projectId ?? ""),
    queryFn: () => api<ProjectButtonInfo[]>(`/projects/${projectId ?? ""}/buttons`),
    enabled: enabled && projectId !== undefined,
  });
}
