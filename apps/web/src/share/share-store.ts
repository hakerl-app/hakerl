import { type ShareInput, shareInputSchema } from "@hakerl/shared";

/** The cache the service worker keeps shares in (public/sw.js); the page takes them over. */
export const SHARE_CACHE = "hakerl-share";

const entryOf = (id: string) => `/share-entry/${id}`;

/** A share waits at most a day (spec 4.18), as the service worker counts it. */
const SHARE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What was shared under this id, checked like any input; null when there is nothing, it is
 * gone, older than a day or it does not pass the check (H3). Only an id of the service worker
 * is looked at.
 */
export async function readShare(id: string): Promise<ShareInput | null> {
  if (!/^[0-9a-f-]{36}$/.test(id) || typeof caches === "undefined") return null;
  try {
    const cache = await caches.open(SHARE_CACHE);
    const hit = await cache.match(entryOf(id));
    if (!hit) return null;
    const raw = (await hit.json()) as Record<string, unknown>;
    // Older than a day, or without a time: gone, also when nothing new was shared since.
    const at = typeof raw["at"] === "number" ? raw["at"] : Number.NaN;
    if (!(Date.now() - at < SHARE_DAY_MS)) {
      await cache.delete(entryOf(id));
      return null;
    }
    const fields = Object.fromEntries(
      (["title", "text", "url"] as const).flatMap((key) => {
        const value = raw[key];
        return typeof value === "string" && value !== "" ? [[key, value]] : [];
      }),
    );
    const checked = shareInputSchema.safeParse(fields);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}

/** Drops a share once it was used or turned down. */
export async function dropShare(id: string): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    await (await caches.open(SHARE_CACHE)).delete(entryOf(id));
  } catch {
    // Nothing to drop.
  }
}

/** Drops every share: on signing out, nothing shared stays for the next person. */
export async function dropAllShares(): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    await caches.delete(SHARE_CACHE);
  } catch {
    // Nothing to drop.
  }
}
