import type {
  MailTestResult,
  SystemInfo,
  UpdateAppSettingsRequest,
  UpdateMailSettingsRequest,
  UpdatePushSettingsRequest,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { MICROSOFT_SETTINGS_KEY } from "@/auth/microsoft";

const KEY = ["system"] as const;

/** Einstellungen → System, for admins (D4): version, address of the app and mail server. */
export function useSystemInfo() {
  return useQuery({ queryKey: KEY, queryFn: () => api<SystemInfo>("/system") });
}

/** Saving the address, the mail server, removing it, and the test mail. */
export function useSystemMutations() {
  const queryClient = useQueryClient();
  // Every answer is the settings as they are now. Whether e-mail is offered to everybody
  // in their notifications changes with them.
  const onSuccess = (info: SystemInfo) => {
    queryClient.setQueryData(KEY, info);
    void queryClient.invalidateQueries({ queryKey: ["notifications", "settings"] });
  };
  return {
    setApp: useMutation({
      mutationFn: (changes: UpdateAppSettingsRequest) =>
        api<SystemInfo>("/system/app", { method: "PUT", body: changes }),
      onSuccess: (info: SystemInfo) => {
        onSuccess(info);
        // The way back from Microsoft (F2) is below this address.
        void queryClient.invalidateQueries({ queryKey: MICROSOFT_SETTINGS_KEY });
      },
    }),
    setMail: useMutation({
      // The password is not kept in the memory of requests.
      gcTime: 0,
      mutationFn: (changes: UpdateMailSettingsRequest) =>
        api<SystemInfo>("/system/mail", { method: "PUT", body: changes }),
      onSuccess,
    }),
    removeMail: useMutation({
      mutationFn: () => api<SystemInfo>("/system/mail", { method: "DELETE" }),
      onSuccess,
    }),
    setPush: useMutation({
      mutationFn: (changes: UpdatePushSettingsRequest) =>
        api<SystemInfo>("/system/push", { method: "PUT", body: changes }),
      onSuccess: (info: SystemInfo) => {
        onSuccess(info);
        void queryClient.invalidateQueries({ queryKey: ["push"] });
      },
    }),
    renewPushKeys: useMutation({
      mutationFn: () => api<SystemInfo>("/system/push/keys", { method: "POST" }),
      onSuccess: (info: SystemInfo) => {
        onSuccess(info);
        void queryClient.invalidateQueries({ queryKey: ["push"] });
      },
    }),
    testMail: useMutation({
      mutationFn: () => api<MailTestResult>("/system/mail/test", { method: "POST" }),
    }),
  };
}
