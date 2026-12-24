import type {
  CurrentUser,
  RecoveryCodes,
  TwoFactorPolicy,
  TwoFactorSetup,
  TwoFactorStatus,
} from "@hakerl/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";

import { TOKENS_KEY } from "@/routes/settings/query-keys";

import { ME_QUERY_KEY } from "./auth";
import { forgetSignInPassword } from "./sign-in-password";

const STATUS_KEY = ["auth", "two-factor"] as const;
const POLICY_KEY = ["auth", "policy"] as const;

/** Where the signed-in user stands with the second factor (I4). */
export function useTwoFactorStatus(enabled = true) {
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => api<TwoFactorStatus>("/auth/two-factor"),
    staleTime: 60_000,
    retry: false,
    enabled,
  });
}

const refreshStatus = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: STATUS_KEY });

/** Asks the server anew where the user stands, after a setup has come to its end. */
export function useRefreshTwoFactorStatus() {
  const queryClient = useQueryClient();
  return () => refreshStatus(queryClient);
}

/** The second step of a sign-in: a code of the app, or a recovery code. */
export function useSecondFactor() {
  const queryClient = useQueryClient();
  return useMutation({
    // Codes and secrets are not kept in the memory of requests (review of step 4).
    gcTime: 0,
    mutationFn: (code: string) =>
      api<CurrentUser>("/auth/login/second-factor", { method: "POST", body: { code } }),
    onSuccess: (user) => {
      // The password of the first step is only needed when it has to be replaced now (V14).
      if (!user.mustChangePassword) forgetSignInPassword();
      queryClient.setQueryData(ME_QUERY_KEY, user);
      // Nothing cached for one user may be shown to the next one.
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== ME_QUERY_KEY[0] });
    },
  });
}

/** Setting up, switching on and off, and new recovery codes. */
export function useTwoFactorMutations() {
  const queryClient = useQueryClient();
  const onSuccess = () => refreshStatus(queryClient);
  return {
    /** Asks for a new secret. The password is needed to replace a second factor in use. */
    setup: useMutation({
      gcTime: 0,
      mutationFn: (password?: string) =>
        api<TwoFactorSetup>("/auth/two-factor/setup", {
          method: "POST",
          body: password === undefined ? {} : { password },
        }),
    }),
    /**
     * Proves the new secret with a first code; the answer shows the recovery codes once.
     * The status is asked anew by whoever shows the codes, once the user has noted them
     * (refreshTwoFactorStatus): before that the view with the codes must not give way.
     */
    enable: useMutation({
      gcTime: 0,
      mutationFn: (code: string) =>
        api<RecoveryCodes>("/auth/two-factor/enable", { method: "POST", body: { code } }),
      // A new second factor ends every access token (F5): the list on the page shows it.
      onSuccess: () => queryClient.invalidateQueries({ queryKey: TOKENS_KEY }),
    }),
    disable: useMutation({
      gcTime: 0,
      mutationFn: (input: { password: string; code: string }) =>
        api<undefined>("/auth/two-factor/disable", { method: "POST", body: input }),
      onSuccess,
    }),
    recoveryCodes: useMutation({
      gcTime: 0,
      mutationFn: (password: string) =>
        api<RecoveryCodes>("/auth/two-factor/recovery-codes", {
          method: "POST",
          body: { password },
        }),
      onSuccess,
    }),
  };
}

/** The rule of the installation: whether everybody needs a second factor. */
export function useTwoFactorPolicy() {
  return useQuery({
    queryKey: POLICY_KEY,
    queryFn: () => api<TwoFactorPolicy>("/auth/policy"),
  });
}

/** The switch of the admins. */
export function useSetTwoFactorPolicy() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (twoFactorRequired: boolean) =>
      api<TwoFactorPolicy>("/auth/policy", { method: "PUT", body: { twoFactorRequired } }),
    onSuccess: (policy) => {
      queryClient.setQueryData(POLICY_KEY, policy);
      return refreshStatus(queryClient);
    },
  });
}

/** Takes the second factor off somebody's account (admins). */
export function useResetTwoFactor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) =>
      api<undefined>(`/users/${userId}/two-factor`, { method: "DELETE" }),
    // The list of users in Einstellungen → Benutzer shows who has a second factor.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin", "users"] }),
  });
}
