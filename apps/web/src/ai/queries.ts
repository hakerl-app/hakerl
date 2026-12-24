import type {
  AiCheck,
  AiCallPage,
  AiSettingsInfo,
  AiStatus,
  AiUsage,
  ProjectAiInfo,
  UpdateAiSettingsRequest,
} from "@hakerl/shared";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { api } from "@/api/client";

const AI_KEY = ["ai"] as const;
const SETTINGS_KEY = [...AI_KEY, "settings"] as const;
const STATUS_KEY = [...AI_KEY, "status"] as const;
const projectKey = (projectId: string) => [...AI_KEY, "project", projectId] as const;

/** The AI settings of the installation, for admins (K6). They never hold the API key. */
export function useAiSettings() {
  return useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: () => api<AiSettingsInfo>("/ai/settings"),
  });
}

/** Changing the AI settings: values, the API key, removing the key. */
export function useAiSettingsMutations() {
  const queryClient = useQueryClient();
  // Every answer is the settings as they are now; who may use the AI can change with them.
  const onSuccess = (settings: AiSettingsInfo) => {
    queryClient.setQueryData(SETTINGS_KEY, settings);
    void queryClient.invalidateQueries({ queryKey: STATUS_KEY });
  };
  return {
    update: useMutation({
      mutationFn: (changes: UpdateAiSettingsRequest) =>
        api<AiSettingsInfo>("/ai/settings", { method: "PUT", body: changes }),
      onSuccess,
    }),
    setKey: useMutation({
      // The key is not kept in the memory of requests once the dialog is closed.
      gcTime: 0,
      mutationFn: (apiKey: string) =>
        api<AiSettingsInfo>("/ai/settings/key", { method: "PUT", body: { apiKey } }),
      onSuccess,
    }),
    /** "Verbindung prüfen" (I12): its cost shows up in the state of the month. */
    check: useMutation({
      mutationFn: () => api<AiCheck>("/ai/settings/check", { method: "POST" }),
      onSettled: () => queryClient.invalidateQueries({ queryKey: SETTINGS_KEY }),
    }),
    removeKey: useMutation({
      mutationFn: () => api<AiSettingsInfo>("/ai/settings/key", { method: "DELETE" }),
      onSuccess,
    }),
  };
}

/**
 * Whether the signed-in user can use the AI: in general, or for the tasks of one project.
 * While this is unknown, and when the AI is off, the interface shows no AI button.
 */
export function useAiStatus(projectId?: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...STATUS_KEY, projectId ?? null],
    queryFn: () =>
      api<AiStatus>(projectId === undefined ? "/ai/status" : `/ai/status?projectId=${projectId}`),
  });
}

/** The AI switch of a project, and whether the user may change it. */
export function useProjectAi(projectId: string, enabled = true) {
  return useQuery({
    queryKey: projectKey(projectId),
    queryFn: () => api<ProjectAiInfo>(`/projects/${projectId}/ai`),
    enabled,
  });
}

export function useSetProjectAi(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) =>
      api<ProjectAiInfo>(`/projects/${projectId}/ai`, { method: "PUT", body: { enabled } }),
    onSuccess: (info) => {
      queryClient.setQueryData(projectKey(projectId), info);
      void queryClient.invalidateQueries({ queryKey: STATUS_KEY });
    },
  });
}

/** What the AI was used for in a month (K7), for admins; without a month the running one. */
export function useAiUsage(month: string | undefined) {
  return useQuery({
    queryKey: [...AI_KEY, "usage", month ?? null],
    queryFn: () => api<AiUsage>(month === undefined ? "/ai/usage" : `/ai/usage?month=${month}`),
    // The month before stays on screen until the chosen one is there: the choice of the
    // month keeps its place and its focus.
    placeholderData: keepPreviousData,
  });
}

/** The log of calls of a month (K7), newest first, a page at a time. */
export function useAiCalls(month: string) {
  return useInfiniteQuery({
    queryKey: [...AI_KEY, "usage", month, "calls"],
    queryFn: ({ pageParam }) =>
      api<AiCallPage>(
        `/ai/usage/calls?month=${month}${pageParam === null ? "" : `&before=${pageParam}`}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
}
