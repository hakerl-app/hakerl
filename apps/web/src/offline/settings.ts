/** The cache with the files of the app (public/sw.js knows the same name). */
export const APP_CACHE = "hakerl-app";

const KEY = "hakerl:offline:v1";

interface DeviceSettings {
  /** Who has switched "Offline-Nutzung" on for this device. */
  readonly users: readonly string[];
  /** Whose answers are kept right now: whoever was signed in last. */
  readonly current: string | null;
}

export function readSettings(): DeviceSettings {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<DeviceSettings>;
    return {
      users: Array.isArray(value.users)
        ? value.users.filter((id): id is string => typeof id === "string")
        : [],
      current: typeof value.current === "string" ? value.current : null,
    };
  } catch {
    return { users: [], current: null };
  }
}

export function writeSettings(settings: DeviceSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Blocked storage: then there is nothing to keep either.
  }
}

/** Browsers keep files and answers only on https and on this very computer. */
export function canWorkOffline(): boolean {
  return (
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "indexedDB" in window &&
    "caches" in window
  );
}
