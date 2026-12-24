import type { ProjectFieldInfo } from "@hakerl/shared";
import { useQuery } from "@tanstack/react-query";

import { api } from "@/api/client";

/** The own fields of a project (A15); "project" events of the live connection load them anew. */
export const fieldsKey = (projectId: string) => ["project", projectId, "fields"] as const;

export function useProjectFields(projectId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: fieldsKey(projectId ?? ""),
    queryFn: () => api<ProjectFieldInfo[]>(`/projects/${projectId ?? ""}/fields`),
    enabled: enabled && projectId !== undefined,
  });
}
