import type {
  ChangePasswordInput,
  CurrentUser,
  LoginInput,
  LoginNextStep,
  UpdateProfileRequest,
} from "@hakerl/shared";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, ApiRequestError } from "@/api/client";
import { clearCommentDrafts } from "@/tasks/comment-draft";

import { forgetForOffer, holdForOffer } from "./passkey-memory";
import { forgetSignInPassword, holdSignInPassword } from "./sign-in-password";
import { signOffPush } from "@/notifications/push";
import { leaveOffline } from "@/offline/offline";
import { dropAllShares } from "@/share/share-store";

export const ME_QUERY_KEY = ["auth", "me"] as const;

/** The signed-in user, or null when nobody is signed in. */
async function fetchCurrentUser(): Promise<CurrentUser | null> {
  try {
    return await api<CurrentUser>("/auth/me");
  } catch (error) {
    if (error instanceof ApiRequestError && error.status === 401) {
      // Nobody is signed in (any more): a password held for the next step has no owner now.
      forgetSignInPassword();
      forgetForOffer();
      return null;
    }
    throw error;
  }
}

/** `data` is undefined while loading, null when signed out. */
export function useCurrentUser() {
  return useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: fetchCurrentUser,
    staleTime: 60_000,
    retry: false,
  });
}

/** Nothing cached for one user may be shown to the next one. */
function removeOtherQueries(queryClient: QueryClient): void {
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== ME_QUERY_KEY[0] });
}

/** Somebody is signed in now, without having typed a password (I13). */
export function signedIn(queryClient: QueryClient, user: CurrentUser): void {
  forgetSignInPassword();
  forgetForOffer();
  queryClient.setQueryData(ME_QUERY_KEY, user);
  removeOtherQueries(queryClient);
}

/**
 * The first step of a sign-in. The answer is the user, or, for somebody with a second
 * factor, the note that the code is asked for next (I4): then nobody is signed in yet.
 */
export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    // What was typed is not kept in the memory of requests once the page has moved on.
    gcTime: 0,
    mutationFn: (input: LoginInput) =>
      api<CurrentUser | LoginNextStep>("/auth/login", { method: "POST", body: input }),
    onSuccess: (result, input) => {
      // For the offer to sign in with Face ID or a finger the next time (I13).
      holdForOffer(input.password, input.email);
      if ("next" in result) {
        // The code is asked for next. Whether the password has to be replaced is known after
        // that step; until then it is kept (V14), for the address it was typed for.
        holdSignInPassword(input.password, input.email);
        return;
      }
      // A temporary password is kept for the one step that replaces it; any other is not.
      if (result.mustChangePassword) holdSignInPassword(input.password, result.email);
      else forgetSignInPassword();
      queryClient.setQueryData(ME_QUERY_KEY, result);
      removeOtherQueries(queryClient);
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      // This browser also signs off at its push service: the next person who signs in here
      // does not get the push messages of this sign-up (D5). The server drops the device with
      // the session anyway.
      await signOffPush();
      // What another app shared and nobody took over stays for nobody (H3).
      await dropAllShares();
      // Nothing kept for working offline stays for the next one (H2).
      await leaveOffline();
      return api<undefined>("/auth/logout", { method: "POST" });
    },
    onSettled: () => {
      // First leave the app (the gate reacts to this), then drop everything the user had loaded
      // and what they left as drafts in this browser (V6).
      queryClient.setQueryData(ME_QUERY_KEY, null);
      removeOtherQueries(queryClient);
      // Requests remember what they sent (passwords, keys): nothing of it stays for the next one.
      queryClient.getMutationCache().clear();
      clearCommentDrafts();
      forgetSignInPassword();
      forgetForOffer();
    },
  });
}

export function useChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    // Old and new password are not kept in the memory of requests.
    gcTime: 0,
    mutationFn: (input: ChangePasswordInput) =>
      api<CurrentUser>("/auth/password", { method: "POST", body: input }),
    onSuccess: (user, input) => {
      forgetSignInPassword();
      // The first sign-in goes on: the offer after it needs the password that counts now.
      const before = queryClient.getQueryData<CurrentUser | null>(ME_QUERY_KEY);
      if (before?.mustChangePassword) holdForOffer(input.newPassword, user.email);
      queryClient.setQueryData(ME_QUERY_KEY, user);
    },
  });
}

export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (changes: UpdateProfileRequest) =>
      api<CurrentUser>("/profile", { method: "PATCH", body: changes }),
    onSuccess: (user, changes) => {
      queryClient.setQueryData(ME_QUERY_KEY, user);
      // The server names the own list in the language of the account (J8).
      if (changes.language !== undefined) {
        void queryClient.invalidateQueries({
          predicate: (query) => query.queryKey[0] !== ME_QUERY_KEY[0],
        });
      }
    },
  });
}
