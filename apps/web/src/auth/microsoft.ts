import {
  type MicrosoftCheck,
  type AuthOptions,
  MICROSOFT_LOGIN_ERRORS,
  type MicrosoftLink,
  type MicrosoftLoginError,
  type MicrosoftLoginInfo,
  type UpdateMicrosoftLoginRequest,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";

import { api } from "@/api/client";
import { USERS_KEY } from "@/routes/settings/query-keys";

/** Which ways to sign in the login page offers (F2). */
export const AUTH_OPTIONS_KEY = ["auth", "options"] as const;
/** The own connection to a Microsoft account. */
export const MICROSOFT_LINK_KEY = ["auth", "microsoft"] as const;
/** The settings of the sign-in with Microsoft, for admins. */
export const MICROSOFT_SETTINGS_KEY = ["admin", "microsoft"] as const;

/** Whether the login page offers "Mit Microsoft anmelden"; asked without signing in. */
export function useAuthOptions(enabled = true) {
  return useQuery({
    queryKey: AUTH_OPTIONS_KEY,
    queryFn: () => api<AuthOptions>("/auth/options"),
    staleTime: 60_000,
    retry: false,
    enabled,
  });
}

/**
 * Where the button "Mit Microsoft anmelden" goes: the server sends the browser on to Microsoft.
 * The page to open afterwards travels along; the server checks it once more.
 */
export function microsoftStartUrl(from: string): string {
  const query = from === "/" ? "" : `?${new URLSearchParams({ from }).toString()}`;
  return `/api/auth/microsoft/start${query}`;
}

/** What the server says in `?microsoft=` after a sign-in with Microsoft. */
export type MicrosoftOutcome = MicrosoftLoginError | "second-factor";

export function microsoftOutcomeOf(value: string | null): MicrosoftOutcome | null {
  if (value === "second-factor") return value;
  return MICROSOFT_LOGIN_ERRORS.find((code) => code === value) ?? null;
}

/** The sentence for a sign-in with Microsoft that did not open a session. */
export function microsoftErrorMessage(t: TFunction, code: MicrosoftLoginError): string {
  switch (code) {
    case "MICROSOFT_DISABLED":
      return t("microsoft.error.disabled");
    case "MICROSOFT_FAILED":
      return t("microsoft.error.failed");
    case "LOGIN_EXPIRED":
      return t("microsoft.error.expired");
    case "MICROSOFT_NO_ACCOUNT":
      return t("microsoft.error.noAccount");
    case "MICROSOFT_OTHER_ACCOUNT":
      return t("microsoft.error.otherAccount");
    case "ACCOUNT_DISABLED":
      return t("errors.accountDisabled");
    case "ACCOUNT_LOCKED":
      return t("microsoft.error.locked");
  }
}

/** Whether the own account is connected to a Microsoft account, and the way to undo it. */
export function useMicrosoftLink() {
  const queryClient = useQueryClient();
  const link = useQuery({
    queryKey: MICROSOFT_LINK_KEY,
    queryFn: () => api<MicrosoftLink>("/auth/microsoft"),
  });
  const unlink = useMutation({
    mutationFn: () => api<MicrosoftLink>("/auth/microsoft", { method: "DELETE" }),
    onSuccess: (next) => {
      queryClient.setQueryData(MICROSOFT_LINK_KEY, next);
    },
  });
  return { link, unlink };
}

/** The settings for admins (Einstellungen → System). */
export function useMicrosoftSettings() {
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: MICROSOFT_SETTINGS_KEY,
    queryFn: () => api<MicrosoftLoginInfo>("/system/microsoft"),
  });
  /** "Verbindung prüfen" (I12). */
  const check = useMutation({
    mutationFn: () => api<MicrosoftCheck>("/system/microsoft/check", { method: "POST" }),
  });
  const stored = (next: MicrosoftLoginInfo) => {
    // What was checked before says nothing about the new settings.
    check.reset();
    queryClient.setQueryData(MICROSOFT_SETTINGS_KEY, next);
    void queryClient.invalidateQueries({ queryKey: AUTH_OPTIONS_KEY });
  };
  const save = useMutation({
    // The client secret is not kept in the memory of requests.
    gcTime: 0,
    mutationFn: (body: UpdateMicrosoftLoginRequest) =>
      api<MicrosoftLoginInfo>("/system/microsoft", { method: "PUT", body }),
    onSuccess: stored,
  });
  const remove = useMutation({
    mutationFn: () => api<MicrosoftLoginInfo>("/system/microsoft", { method: "DELETE" }),
    onSuccess: stored,
  });
  return { settings, save, remove, check };
}

/** An admin undoes the connection of an account to its Microsoft account. */
export function useUnlinkUserMicrosoft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) =>
      api<MicrosoftLink>(`/users/${userId}/microsoft`, { method: "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: USERS_KEY }),
  });
}
