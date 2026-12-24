import type { CurrentUser, PasskeyInfo, PasskeysInfo } from "@hakerl/shared";
import {
  browserSupportsWebAuthn,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";

import { api } from "@/api/client";

import { signedIn } from "./auth";
import { errorMessage } from "./error-message";
import { rememberPasskeyUsed } from "./passkey-memory";

/** The own passkeys (I13). */
export const PASSKEYS_KEY = ["auth", "passkeys"] as const;

/** The device or the person said no, or there was no answer in time. */
class DeviceRefused extends Error {}

/** Asks the device; whatever it does not give is the same to the person: try again. */
async function ask<T>(question: () => Promise<T>): Promise<T> {
  try {
    return await question();
  } catch (error) {
    // The same device twice: the browser says so with a name of its own.
    if (isKnownDevice(error)) {
      rememberPasskeyUsed();
      throw error;
    }
    throw new DeviceRefused("no answer of the device", { cause: error });
  }
}

/** The device already has a passkey for this account. */
export const isKnownDevice = (error: unknown): boolean =>
  error instanceof Error && error.name === "InvalidStateError";

export function passkeyError(t: TFunction, error: unknown): string {
  if (error instanceof DeviceRefused) return t("passkeys.error.device");
  if (isKnownDevice(error)) return t("passkeys.error.known");
  return errorMessage(t, error);
}

/** Whether passkeys can be used on this page, in this browser. */
export function passkeysWorkHere(origin: string | null | undefined): boolean {
  return origin === window.location.origin && browserSupportsWebAuthn();
}

/** Whether an address can have passkeys at all: https and a name, no IP address. */
export function passkeysPossibleAt({ protocol, hostname }: Location): boolean {
  return (
    browserSupportsWebAuthn() &&
    protocol === "https:" &&
    !/^[\d.]+$/.test(hostname) &&
    !hostname.startsWith("[")
  );
}

export function usePasskeys() {
  return useQuery({ queryKey: PASSKEYS_KEY, queryFn: () => api<PasskeysInfo>("/auth/passkeys") });
}

/** Signs in with a passkey: the device offers what it has, no address is typed. */
export function useSignInWithPasskey() {
  const queryClient = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: async () => {
      const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>(
        "/auth/passkeys/login/options",
        { method: "POST" },
      );
      const credential = await ask(() => startAuthentication({ optionsJSON }));
      return api<CurrentUser>("/auth/passkeys/login", { method: "POST", body: { credential } });
    },
    onSuccess: (user) => {
      rememberPasskeyUsed();
      signedIn(queryClient, user);
    },
  });
}

export function usePasskeyMutations() {
  const queryClient = useQueryClient();
  const settle = () => queryClient.invalidateQueries({ queryKey: PASSKEYS_KEY });
  return {
    add: useMutation({
      // The password is not kept in the memory of requests.
      gcTime: 0,
      mutationFn: async ({ name, password }: { name: string; password: string }) => {
        const optionsJSON = await api<PublicKeyCredentialCreationOptionsJSON>(
          "/auth/passkeys/options",
          { method: "POST", body: { password } },
        );
        const credential = await ask(() => startRegistration({ optionsJSON }));
        return api<PasskeyInfo>("/auth/passkeys", { method: "POST", body: { name, credential } });
      },
      onSuccess: () => {
        rememberPasskeyUsed();
        return settle();
      },
    }),
    remove: useMutation({
      gcTime: 0,
      mutationFn: ({ id, password }: { id: string; password: string }) =>
        api<undefined>(`/auth/passkeys/${id}/delete`, { method: "POST", body: { password } }),
      onSettled: settle,
    }),
  };
}
