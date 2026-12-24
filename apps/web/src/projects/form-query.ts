import type { ProjectFormInfo } from "@hakerl/shared";
import { useQuery } from "@tanstack/react-query";

import { api } from "@/api/client";

/** The form of a project (E5); "project" events of the live connection load it anew. */
export const formKey = (projectId: string) => ["project", projectId, "form"] as const;

export function useProjectForm(projectId: string) {
  return useQuery({
    queryKey: formKey(projectId),
    queryFn: () => api<ProjectFormInfo>(`/projects/${projectId}/form`),
  });
}
