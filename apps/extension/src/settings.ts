/**
 * What the extension keeps (F7): the address of Hakerl, the access token and who it belongs to,
 * and the last place a task went. Only in `storage.local`: the token never syncs to other
 * devices through `storage.sync`.
 */

/** The address and token of one installation of Hakerl. */
export interface Settings {
  /** The origin of Hakerl, e.g. "https://hakerl.example.at", without a path. */
  readonly base: string;
  readonly token: string;
  /** Who the token belongs to, as Hakerl said when it was checked. */
  readonly name: string;
  readonly email: string;
}

/** Where the last task went: the inbox or the id of a list or project. */
export type Target = "inbox" | { readonly projectId: string };

export type AddressResult =
  | { readonly ok: true; readonly origin: string; readonly insecure: boolean }
  | { readonly ok: false };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The origin of an address as typed: "hakerl.example.at" means https. Only http and https,
 * no user name or password in it. A path is dropped: Hakerl lives at the root of its address.
 * Plain http away from this computer is allowed, with a warning.
 */
export function parseAddress(input: string): AddressResult {
  const typed = input.trim();
  if (typed === "") return { ok: false };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false };
  if (url.username !== "" || url.password !== "" || url.hostname === "") return { ok: false };
  return {
    ok: true,
    origin: url.origin,
    insecure: url.protocol === "http:" && !LOCAL_HOSTS.has(url.hostname),
  };
}

/**
 * The pattern of the one host permission the extension asks for: this scheme and host. Without
 * the port, because Firefox refuses a pattern that names one; without it, every port counts.
 */
export function originPattern(origin: string): string {
  const { protocol, hostname } = new URL(origin);
  return `${protocol}//${hostname}/*`;
}

const SETTINGS = "settings";
const TARGET = "lastTarget";

type Storage = Pick<chrome.storage.StorageArea, "get" | "set" | "remove">;

function isSettings(value: unknown): value is Settings {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record["base"] === "string" &&
    typeof record["token"] === "string" &&
    typeof record["name"] === "string" &&
    typeof record["email"] === "string"
  );
}

export async function loadSettings(
  storage: Storage = chrome.storage.local,
): Promise<Settings | null> {
  const stored = await storage.get(SETTINGS);
  const value = stored[SETTINGS];
  return isSettings(value) ? value : null;
}

export async function saveSettings(
  settings: Settings,
  storage: Storage = chrome.storage.local,
): Promise<void> {
  await storage.set({ [SETTINGS]: settings });
}

/** Forgets the token and the last place, as "Trennen" does. */
export async function clearSettings(storage: Storage = chrome.storage.local): Promise<void> {
  await storage.remove([SETTINGS, TARGET]);
}

export async function loadTarget(storage: Storage = chrome.storage.local): Promise<Target> {
  const stored = await storage.get(TARGET);
  const value = stored[TARGET];
  return typeof value === "string" && value !== "inbox" ? { projectId: value } : "inbox";
}

export async function saveTarget(
  target: Target,
  storage: Storage = chrome.storage.local,
): Promise<void> {
  await storage.set({ [TARGET]: target === "inbox" ? "inbox" : target.projectId });
}
