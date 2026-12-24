import type {
  CreateSavedFilterRequest,
  FavoritesInfo,
  SavedFilterInfo,
  UpdateSavedFilterRequest,
  ViewTask,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { VIEWS_KEY } from "@/tasks/queries";

export const SAVED_FILTERS_KEY = ["saved-filters"] as const;
export const FAVORITES_KEY = ["favorites"] as const;

/** The user's saved filters (B7), in the order set by hand. */
export function useSavedFilters() {
  return useQuery({
    queryKey: SAVED_FILTERS_KEY,
    queryFn: () => api<SavedFilterInfo[]>("/saved-filters"),
  });
}

/**
 * The open tasks a saved filter finds, across projects like a fixed view. Under the key of the
 * views, so that every change to a task loads it again.
 */
export function useSavedFilterTasks(id: string) {
  return useQuery({
    queryKey: [...VIEWS_KEY, "saved-filter", id],
    queryFn: () => api<ViewTask[]>(`/saved-filters/${id}/tasks`),
  });
}

/** Every change answers with all filters, which replace the cached ones. */
export function useSavedFilterMutations() {
  const queryClient = useQueryClient();
  const onSuccess = (filters: SavedFilterInfo[]) => {
    queryClient.setQueryData(SAVED_FILTERS_KEY, filters);
  };
  return {
    create: useMutation({
      mutationFn: (body: CreateSavedFilterRequest) =>
        api<SavedFilterInfo[]>("/saved-filters", { method: "POST", body }),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({ id, changes }: { id: string; changes: UpdateSavedFilterRequest }) =>
        api<SavedFilterInfo[]>(`/saved-filters/${id}`, { method: "PATCH", body: changes }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) =>
        api<SavedFilterInfo[]>(`/saved-filters/${id}`, { method: "DELETE" }),
      onSuccess,
    }),
  };
}

/** The projects and lists the user pinned to the sidebar (G6). */
export function useFavorites() {
  return useQuery({
    queryKey: FAVORITES_KEY,
    queryFn: () => api<FavoritesInfo>("/favorites"),
  });
}

/** Pins a project or takes it off; the answer replaces the cached favorites. */
export function useFavoriteMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, pinned }: { projectId: string; pinned: boolean }) =>
      api<FavoritesInfo>(`/projects/${projectId}/favorite`, {
        method: pinned ? "PUT" : "DELETE",
      }),
    onSuccess: (favorites) => {
      queryClient.setQueryData(FAVORITES_KEY, favorites);
    },
  });
}
