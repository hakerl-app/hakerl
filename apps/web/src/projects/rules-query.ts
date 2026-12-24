import type { ProjectRuleInfo } from "@hakerl/shared";
import { useQuery } from "@tanstack/react-query";

import { api } from "@/api/client";

/** The rules of a project (E3); "project" events of the live connection load them anew. */
export const rulesKey = (projectId: string) => ["project", projectId, "rules"] as const;

export function useProjectRules(projectId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: rulesKey(projectId ?? ""),
    queryFn: () => api<ProjectRuleInfo[]>(`/projects/${projectId ?? ""}/rules`),
    enabled: enabled && projectId !== undefined,
  });
}
