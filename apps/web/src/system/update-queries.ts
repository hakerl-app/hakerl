import type { BackupInfo, StartUpdateRequest, UpdateInfo } from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";

const KEY = ["system", "update"] as const;
/** How often the page asks while the service on the host has something to do. */
const BUSY_MS = 3000;

/** Whether the service has something to do, or was asked to. */
export const isBusy = (info: UpdateInfo): boolean =>
  info.state === "checking" || info.state === "requested" || info.state === "running";

/**
 * Updates from the app (I10), for admins. While an update runs the server goes away for a
 * moment: the last answer stays, `error` is set, and the page keeps asking.
 */
export function useUpdateInfo(enabled = true) {
  return useQuery({
    queryKey: KEY,
    queryFn: () => api<UpdateInfo>("/system/update"),
    enabled,
    // The service looks for a new version once a day.
    staleTime: 60_000,
    retry: false,
    refetchInterval: ({ state }) => (state.data && isBusy(state.data) ? BUSY_MS : false),
  });
}

/** What is known about the backups of the server (I11), for admins. */
export function useBackupInfo() {
  return useQuery({
    queryKey: ["system", "backup"],
    queryFn: () => api<BackupInfo>("/system/backup"),
    staleTime: 60_000,
  });
}

export function useUpdateMutations() {
  const queryClient = useQueryClient();
  const onSuccess = (info: UpdateInfo) => {
    queryClient.setQueryData(KEY, info);
  };
  return {
    check: useMutation({
      mutationFn: () => api<UpdateInfo>("/system/update/check", { method: "POST" }),
      onSuccess,
    }),
    start: useMutation({
      // Password and code are not kept in the memory of requests.
      gcTime: 0,
      mutationFn: (body: StartUpdateRequest) =>
        api<UpdateInfo>("/system/update", { method: "POST", body }),
      onSuccess,
    }),
  };
}
