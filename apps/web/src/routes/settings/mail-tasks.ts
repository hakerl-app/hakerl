import type {
  MailAddress,
  MailInboxInfo,
  MailInboxTestResult,
  UpdateMailInboxRequest,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";

/** The own address for tasks by e-mail (F6). */
export const MAIL_ADDRESS_KEY = ["mail-address"] as const;
/** The mailbox for tasks, for admins (F6). */
export const MAIL_INBOX_KEY = ["admin", "mail-inbox"] as const;

/** The own address and a new key for it. */
export function useMailAddress() {
  const queryClient = useQueryClient();
  const address = useQuery({
    queryKey: MAIL_ADDRESS_KEY,
    queryFn: () => api<MailAddress>("/me/mail-address"),
  });
  const renew = useMutation({
    mutationFn: () => api<MailAddress>("/me/mail-address/renew", { method: "POST" }),
    onSuccess: (next) => {
      queryClient.setQueryData(MAIL_ADDRESS_KEY, next);
    },
  });
  return { address, renew };
}

/** The mailbox: its settings and status (refreshed every minute), and the test. */
export function useMailInbox() {
  const queryClient = useQueryClient();
  const info = useQuery({
    queryKey: MAIL_INBOX_KEY,
    queryFn: () => api<MailInboxInfo>("/system/mail-inbox"),
    // The status follows the fetching, which runs once a minute.
    refetchInterval: 60_000,
  });
  const stored = (next: MailInboxInfo) => {
    queryClient.setQueryData(MAIL_INBOX_KEY, next);
    // The own address of the admin comes and goes with the mailbox.
    void queryClient.invalidateQueries({ queryKey: MAIL_ADDRESS_KEY });
  };
  const save = useMutation({
    // The password is not kept in the memory of requests.
    gcTime: 0,
    mutationFn: (body: UpdateMailInboxRequest) =>
      api<MailInboxInfo>("/system/mail-inbox", { method: "PUT", body }),
    onSuccess: stored,
  });
  const remove = useMutation({
    mutationFn: () => api<MailInboxInfo>("/system/mail-inbox", { method: "DELETE" }),
    onSuccess: stored,
  });
  const test = useMutation({
    mutationFn: () => api<MailInboxTestResult>("/system/mail-inbox/test", { method: "POST" }),
  });
  return { info, save, remove, test };
}
