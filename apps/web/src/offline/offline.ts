import type { BoardInfo, CurrentUser, MyDayInfo, ProjectInfo } from "@hakerl/shared";
import type { QueryClient } from "@tanstack/react-query";

import { api, ApiRequestError, request, setApiLayer } from "@/api/client";
import { ME_QUERY_KEY } from "@/auth/auth";

import { dropAppFiles, keepAppFiles } from "./app-files";
import { OfflineLayer, type OfflineSnapshot } from "./layer";
import { canWorkOffline, readSettings, writeSettings } from "./settings";
import { browserStore } from "./store";

const PROBE_MS = 20_000;
const REFRESH_MS = 30 * 60 * 1000;
/** Opened tasks are kept by themselves; of the others the first of the own lists. */
const TASKS_KEPT = 60;
const OLD_MS = 12 * 60 * 60 * 1000;

const NOTHING: OfflineSnapshot = { offline: false, entries: [], sending: false };

let layer: OfflineLayer | null = null;
let stop: (() => void) | null = null;
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};

export const offlineState = {
  layer: () => layer,
  snapshot: () => layer?.getSnapshot() ?? NOTHING,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** One tab at a time sends the outbox. */
const alone = async (work: () => Promise<void>) => {
  await navigator.locks.request("hakerl-outbox", work);
};

function begin(queryClient: QueryClient, userId: string): void {
  if (layer?.userId === userId) return;
  end();
  const channel = new BroadcastChannel("hakerl-offline");
  const current = new OfflineLayer({
    store: browserStore(),
    request,
    userId,
    channel,
    alone,
    onBack: () => {
      void queryClient.invalidateQueries();
    },
    onEnded: () => {
      const settings = readSettings();
      writeSettings({ ...settings, current: null });
      end();
      void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
    },
  });
  layer = current;
  setApiLayer(current);
  // The layer answers without a connection too, so nothing waits for the browser to say that
  // the network is back. What only the server can say is not asked again and again.
  queryClient.setDefaultOptions({
    queries: {
      networkMode: "always",
      retry: (count, error) =>
        !(error instanceof ApiRequestError && error.code === "OFFLINE") && count < 3,
    },
    mutations: { networkMode: "always" },
  });
  const unsubscribe = current.subscribe(tell);

  const back = () => {
    void current.probe();
  };
  const gone = () => {
    current.lost();
  };
  const probing = window.setInterval(() => {
    const { offline, entries } = current.getSnapshot();
    if (offline || entries.some((entry) => !entry.problem)) back();
  }, PROBE_MS);
  const refreshing = window.setInterval(() => {
    if (document.visibilityState === "visible") void keepUp(current);
  }, REFRESH_MS);
  const first = window.setTimeout(() => {
    void keepUp(current);
  }, 3000);
  window.addEventListener("online", back);
  window.addEventListener("offline", gone);
  stop = () => {
    unsubscribe();
    channel.close();
    window.clearInterval(probing);
    window.clearInterval(refreshing);
    window.clearTimeout(first);
    window.removeEventListener("online", back);
    window.removeEventListener("offline", gone);
  };
  tell();
}

function end(): void {
  if (!layer) return;
  stop?.();
  stop = null;
  layer = null;
  setApiLayer(null);
  tell();
}

/** Keeps the files of the app and the lists somebody needs, before the connection is gone. */
async function keepUp(current: OfflineLayer): Promise<void> {
  if (current.getSnapshot().offline) return;
  await keepAppFiles().catch(() => {
    // The next start tries again.
  });
  // One after the other: this is no hurry, and the page comes first.
  const load = async <T>(path: string): Promise<T | null> => {
    if (layer !== current || current.getSnapshot().offline) return null;
    return api<T>(path).catch(() => null);
  };
  await load("/auth/me");
  const inbox = await load<ProjectInfo>("/inbox");
  for (const path of ["/projects", "/folders", "/favorites", "/saved-filters", "/labels"]) {
    await load(path);
  }
  for (const view of ["counts", "today", "planned", "important", "assigned", "overdue"]) {
    await load(`/views/${view}`);
  }
  const myDay = await load<MyDayInfo>("/my-day");
  const board = inbox ? await load<BoardInfo>(`/projects/${inbox.id}/board`) : null;
  const tasks = [...(myDay?.tasks ?? []), ...(board?.tasks ?? [])].filter((task) => !task.done);
  for (const { id } of tasks.slice(0, TASKS_KEPT)) {
    const at = current.stampOfKept(`/tasks/${id}`);
    if (at === null || Date.now() - at > OLD_MS) await load(`/tasks/${id}`);
  }
}

/** At the start of the app, before the first page: whoever was here last may go on. */
export function startOffline(queryClient: QueryClient): void {
  const { users, current } = readSettings();
  if (current && users.includes(current) && canWorkOffline()) begin(queryClient, current);
}

/** Somebody is signed in: with the switch on, their data is kept from now on. */
export function offlineFor(queryClient: QueryClient, user: Pick<CurrentUser, "id">): void {
  const settings = readSettings();
  if (!settings.users.includes(user.id) || !canWorkOffline()) return;
  if (settings.current !== user.id) writeSettings({ ...settings, current: user.id });
  begin(queryClient, user.id);
}

export async function switchOn(queryClient: QueryClient, userId: string): Promise<void> {
  // The files first: without them the switch would promise something it cannot keep.
  await navigator.serviceWorker.ready;
  await keepAppFiles();
  // Asked for, so that the browser does not clear it away when it needs room. No is no harm.
  await navigator.storage.persist().catch(() => false);
  const { users } = readSettings();
  writeSettings({ users: [...new Set([...users, userId])], current: userId });
  begin(queryClient, userId);
  if (layer) await keepUp(layer);
}

/** Off again: everything kept on this device goes, with the outbox. */
export async function switchOff(userId: string): Promise<void> {
  const { users } = readSettings();
  const left = users.filter((id) => id !== userId);
  writeSettings({ users: left, current: null });
  await layer?.forget({ outbox: true });
  end();
  if (left.length === 0) await dropAppFiles();
}

/** Signing out: what was kept goes, and what was never sent as well (the user was asked). */
export async function leaveOffline(): Promise<void> {
  const current = layer;
  if (!current) return;
  writeSettings({ ...readSettings(), current: null });
  try {
    await current.forget({ outbox: true });
  } finally {
    end();
  }
}
