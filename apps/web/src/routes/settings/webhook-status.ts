import { useQuery } from "@tanstack/react-query";

import { api } from "@/api/client";

import { WEBHOOK_STATUS_KEY } from "./query-keys";

/**
 * Whether the admin allows webhooks (F5): only then the settings show "Schnittstellen".
 * Members ask this too; the answer holds nothing but yes or no.
 */
export function useWebhookStatus() {
  return useQuery({
    queryKey: WEBHOOK_STATUS_KEY,
    queryFn: () => api<{ enabled: boolean }>("/webhooks/status"),
    staleTime: 60_000,
  });
}
