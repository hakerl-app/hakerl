import type { FolderInfo, UpdateFolderRequest } from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";

export const FOLDERS_KEY = ["folders"] as const;
/** Moves into and out of folders: while several are on their way, the last answer counts. */
const PLACE_KEY = ["folders", "place"] as const;

/** The user's own folders (B5), in the order set by hand. */
export function useFolders() {
  return useQuery({ queryKey: FOLDERS_KEY, queryFn: () => api<FolderInfo[]>("/folders") });
}

/** Every change answers with all folders, which replace the cached ones. */
export function useFolderMutations() {
  const queryClient = useQueryClient();
  const onSuccess = (folders: FolderInfo[]) => {
    queryClient.setQueryData(FOLDERS_KEY, folders);
  };
  return {
    create: useMutation({
      mutationFn: (name: string) =>
        api<FolderInfo[]>("/folders", { method: "POST", body: { name } }),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({ id, changes }: { id: string; changes: UpdateFolderRequest }) =>
        api<FolderInfo[]>(`/folders/${id}`, { method: "PATCH", body: changes }),
      // Opening and closing shows at once; a failure puts the folder back.
      onMutate: async ({ id, changes }) => {
        if (changes.collapsed === undefined) return { before: undefined };
        await queryClient.cancelQueries({ queryKey: FOLDERS_KEY });
        const before = queryClient.getQueryData<FolderInfo[]>(FOLDERS_KEY);
        if (before) {
          queryClient.setQueryData<FolderInfo[]>(
            FOLDERS_KEY,
            before.map((folder) =>
              folder.id === id ? { ...folder, collapsed: changes.collapsed ?? false } : folder,
            ),
          );
        }
        return { before };
      },
      // This one counts itself while it settles: only the last of several writes the cache.
      onError: (_error, _variables, context) => {
        if (queryClient.isMutating({ mutationKey: PLACE_KEY }) > 1) return;
        if (context?.before) queryClient.setQueryData(FOLDERS_KEY, context.before);
        void queryClient.invalidateQueries({ queryKey: FOLDERS_KEY });
      },
      onSuccess: (folders: FolderInfo[]) => {
        if (queryClient.isMutating({ mutationKey: PLACE_KEY }) > 1) return;
        onSuccess(folders);
      },
    }),
    remove: useMutation({
      mutationFn: (id: string) => api<FolderInfo[]>(`/folders/${id}`, { method: "DELETE" }),
      onSuccess,
    }),
    /**
     * Puts a project or list into a folder, or takes it out (null). It shows at once; the
     * server follows, and a failure puts it back (design guide, "Zustände und Bewegung").
     */
    place: useMutation({
      mutationKey: PLACE_KEY,
      mutationFn: ({ projectId, folderId }: { projectId: string; folderId: string | null }) =>
        api<FolderInfo[]>(`/projects/${projectId}/folder`, { method: "PUT", body: { folderId } }),
      onMutate: async ({ projectId, folderId }) => {
        await queryClient.cancelQueries({ queryKey: FOLDERS_KEY });
        const before = queryClient.getQueryData<FolderInfo[]>(FOLDERS_KEY);
        if (before) {
          queryClient.setQueryData<FolderInfo[]>(
            FOLDERS_KEY,
            before.map((folder) => ({
              ...folder,
              projectIds: [
                ...folder.projectIds.filter((id) => id !== projectId),
                ...(folder.id === folderId ? [projectId] : []),
              ],
            })),
          );
        }
        return { before };
      },
      // This one counts itself while it settles: only the last of several writes the cache.
      onError: (_error, _variables, context) => {
        if (queryClient.isMutating({ mutationKey: PLACE_KEY }) > 1) return;
        if (context?.before) queryClient.setQueryData(FOLDERS_KEY, context.before);
        void queryClient.invalidateQueries({ queryKey: FOLDERS_KEY });
      },
      onSuccess: (folders: FolderInfo[]) => {
        if (queryClient.isMutating({ mutationKey: PLACE_KEY }) > 1) return;
        onSuccess(folders);
      },
    }),
  };
}
