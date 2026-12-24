import type {
  CopyProjectRequest,
  CreateProjectFromDraftRequest,
  CreateProjectRequest,
  CustomerInfo,
  ProjectDetails,
  ProjectInfo,
  SetProjectSharesRequest,
  TeamInfo,
  UpdateProjectRequest,
  UserSummary,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";

export const PROJECTS_KEY = ["projects"] as const;
const projectKey = (id: string) => ["projects", id] as const;

/** All projects the user can see (also feeds the sidebar). */
export function useProjects() {
  return useQuery({ queryKey: PROJECTS_KEY, queryFn: () => api<ProjectInfo[]>("/projects") });
}

/** The archived projects and lists the user can see (C5). */
export function useArchivedProjects() {
  return useQuery({
    queryKey: [...PROJECTS_KEY, "archived"],
    queryFn: () => api<ProjectInfo[]>("/projects?archived=true"),
  });
}

/** The user's inbox (B3). It behaves like a project with a fixed name and no sharing. */
export const INBOX_KEY = ["projects", "inbox"] as const;
export const fetchInbox = () => api<ProjectInfo>("/inbox");

export function useInbox() {
  return useQuery({ queryKey: INBOX_KEY, queryFn: fetchInbox });
}

export function useProject(id: string) {
  return useQuery({
    queryKey: projectKey(id),
    queryFn: () => api<ProjectDetails>(`/projects/${id}`),
    retry: false,
  });
}

/** People one can share with or hand a project to. */
export function useDirectory() {
  return useQuery({
    queryKey: ["directory", "users"],
    queryFn: () => api<UserSummary[]>("/directory/users"),
  });
}

/** People who can be assigned to tasks of a project (those with access to it). */
export function useProjectPeople(projectId: string) {
  return useQuery({
    queryKey: ["projects", projectId, "people"],
    queryFn: () => api<UserSummary[]>(`/projects/${projectId}/people`),
  });
}

/**
 * People who can be assigned to a task and mentioned in its comments: those with access to its
 * project, or to any of its projects when it stands in further ones (A17).
 */
export function useTaskPeople(task: {
  readonly id: string;
  readonly projectId: string;
  readonly alsoIn?: readonly unknown[];
  readonly homeRole?: unknown;
}) {
  const wide = (task.alsoIn?.length ?? 0) > 0 || task.homeRole !== undefined;
  return useQuery({
    queryKey: wide ? ["task", task.id, "people"] : ["projects", task.projectId, "people"],
    queryFn: () =>
      api<UserSummary[]>(wide ? `/tasks/${task.id}/people` : `/projects/${task.projectId}/people`),
  });
}

export function useTeams() {
  return useQuery({ queryKey: ["teams"], queryFn: () => api<TeamInfo[]>("/teams") });
}

/** Customers that can be chosen (archived ones cannot, spec 4.5). */
export function useActiveCustomers() {
  return useQuery({
    queryKey: ["customers", "active"],
    queryFn: () => api<CustomerInfo[]>("/customers?status=ACTIVE"),
  });
}

export function useCreateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<CreateProjectRequest>) =>
      api<ProjectInfo>("/projects", { method: "POST", body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PROJECTS_KEY }),
  });
}

/** Creates the project of a draft (K2, K5): board, columns and tasks in one step. */
export function useCreateProjectFromDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateProjectFromDraftRequest) =>
      api<ProjectInfo>("/ai/project/apply", { method: "POST", body }),
    // New tasks with dates: the views and the counters change as well.
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

/**
 * Archiving and restoring a project (C5). Both change what the views, the counters, the
 * folders, "Mein Tag" and the search show, so everything on screen is fetched anew.
 */
export function useProjectArchive() {
  const queryClient = useQueryClient();
  const onSettled = () => queryClient.invalidateQueries();
  return {
    archive: useMutation({
      mutationFn: (id: string) =>
        api<ProjectDetails>(`/projects/${id}/archive`, { method: "POST" }),
      onSettled,
    }),
    restore: useMutation({
      mutationFn: (id: string) =>
        api<ProjectDetails>(`/projects/${id}/restore`, { method: "POST" }),
      onSettled,
    }),
  };
}

/** Copies a project (C5); the answer is the copy. */
export function useCopyProject(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Partial<CopyProjectRequest>) =>
      api<ProjectInfo>(`/projects/${id}/copy`, { method: "POST", body }),
    // A copy can bring due tasks and assignments: the counters and views change with it.
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

/** Changes that all refresh the project and the list. */
export function useProjectMutations(id: string) {
  const queryClient = useQueryClient();
  const onSettled = () => queryClient.invalidateQueries({ queryKey: PROJECTS_KEY });
  return {
    update: useMutation({
      mutationFn: (changes: UpdateProjectRequest) =>
        api<ProjectInfo>(`/projects/${id}`, { method: "PATCH", body: changes }),
      onSettled: (_data, _error, changes) => {
        // The customer of the project applies to its tasks: the board carries it.
        if (changes.customerId !== undefined) {
          void queryClient.invalidateQueries({ queryKey: ["board", id] });
        }
        return onSettled();
      },
    }),
    setShares: useMutation({
      mutationFn: (shares: SetProjectSharesRequest) =>
        api<ProjectDetails>(`/projects/${id}/shares`, { method: "PUT", body: shares }),
      onSettled,
    }),
    transfer: useMutation({
      mutationFn: (userId: string) =>
        api<ProjectDetails>(`/projects/${id}/owner`, { method: "POST", body: { userId } }),
      onSettled,
    }),
  };
}
