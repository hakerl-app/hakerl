import type { PushConfig, PushDevice } from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";

import { disablePush, enablePush, pushState } from "./push";

const KEY = ["push"] as const;
const CONFIG_KEY = [...KEY, "config"] as const;
const DEVICES_KEY = [...KEY, "devices"] as const;
const STATE_KEY = [...KEY, "state"] as const;

/** Whether the admin has switched push on (D5), and the key for the browser. */
export function usePushConfig() {
  return useQuery({ queryKey: CONFIG_KEY, queryFn: () => api<PushConfig>("/push/config") });
}

/** The devices of the user that are signed up. */
export function usePushDevices(enabled = true) {
  return useQuery({
    queryKey: DEVICES_KEY,
    queryFn: () => api<PushDevice[]>("/push/subscriptions"),
    enabled,
  });
}

/** The state of push on this device, as the browser says it. */
export function usePushState() {
  return useQuery({ queryKey: STATE_KEY, queryFn: pushState, staleTime: Infinity });
}

/** Switching this device on and off, and removing a device from the list. */
export function usePushMutations() {
  const queryClient = useQueryClient();
  const done = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: DEVICES_KEY }),
      queryClient.invalidateQueries({ queryKey: STATE_KEY }),
      // Whether push can reach the user decides what is stored for them.
      queryClient.invalidateQueries({ queryKey: ["notifications", "settings"] }),
    ]);
  };
  return {
    enable: useMutation({
      mutationFn: (config: PushConfig) => enablePush(config),
      onSuccess: (state) => {
        queryClient.setQueryData(STATE_KEY, state);
      },
      onSettled: done,
    }),
    disable: useMutation({
      mutationFn: (devices: readonly PushDevice[]) => disablePush(devices),
      onSuccess: (state) => {
        queryClient.setQueryData(STATE_KEY, state);
      },
      onSettled: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/push/subscriptions/${id}`, { method: "DELETE" }),
      onSettled: done,
    }),
  };
}
