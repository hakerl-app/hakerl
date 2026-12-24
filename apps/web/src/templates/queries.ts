import type {
  ApplyProjectTemplateRequest,
  CreateProjectTemplateRequest,
  CreateTaskTemplateRequest,
  ProjectDetails,
  ProjectTemplateInfo,
  TaskTemplateInfo,
  UpdateTemplateRequest,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { PROJECTS_KEY } from "@/projects/queries";

/** The templates of both kinds (E1, E2); the live event "templates" loads them again. */
export const TEMPLATES_KEY = ["templates"] as const;
const TASK_TEMPLATES_KEY = [...TEMPLATES_KEY, "task"] as const;
const PROJECT_TEMPLATES_KEY = [...TEMPLATES_KEY, "project"] as const;

export type TemplateKind = "task" | "project";

/** The task templates the user sees: own ones and those of the team. */
export function useTaskTemplates(enabled = true) {
  return useQuery({
    queryKey: TASK_TEMPLATES_KEY,
    queryFn: () => api<TaskTemplateInfo[]>("/task-templates"),
    enabled,
  });
}

/** The project templates the user sees: own ones and those of the team. */
export function useProjectTemplates(enabled = true) {
  return useQuery({
    queryKey: PROJECT_TEMPLATES_KEY,
    queryFn: () => api<ProjectTemplateInfo[]>("/project-templates"),
    enabled,
  });
}

const pathOf = (kind: TemplateKind) => (kind === "task" ? "/task-templates" : "/project-templates");
const keyOf = (kind: TemplateKind) =>
  kind === "task" ? TASK_TEMPLATES_KEY : PROJECT_TEMPLATES_KEY;

type CreateBody<K extends TemplateKind> = K extends "task"
  ? CreateTaskTemplateRequest
  : CreateProjectTemplateRequest;
type Listed<K extends TemplateKind> = K extends "task" ? TaskTemplateInfo : ProjectTemplateInfo;

/** Every change answers with all templates of the kind, which replace the cached ones. */
export function useTemplateMutations<K extends TemplateKind>(kind: K) {
  const queryClient = useQueryClient();
  const onSuccess = (templates: Listed<K>[]) => {
    queryClient.setQueryData(keyOf(kind), templates);
  };
  return {
    create: useMutation({
      mutationFn: (body: CreateBody<K>) => api<Listed<K>[]>(pathOf(kind), { method: "POST", body }),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({ id, changes }: { id: string; changes: UpdateTemplateRequest }) =>
        api<Listed<K>[]>(`${pathOf(kind)}/${id}`, { method: "PATCH", body: changes }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<Listed<K>[]>(`${pathOf(kind)}/${id}`, { method: "DELETE" }),
      onSuccess,
    }),
  };
}

/** A new project or list from a template (E2), with a name and a start date. */
export function useApplyProjectTemplate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: ApplyProjectTemplateRequest & { id: string }) =>
      api<ProjectDetails>(`/project-templates/${id}/apply`, { method: "POST", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PROJECTS_KEY }),
  });
}
