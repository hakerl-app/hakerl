import type { PushConfig, PushDevice } from "@hakerl/shared";

import { api } from "@/api/client";

/**
 * Push on this device (D5), as the browser offers it. The states as the settings say them:
 * - unsupported: the browser cannot take push messages
 * - insecure: only over HTTPS
 * - install-first: on an iPhone or iPad only from the app on the home screen
 * - blocked: the user or the browser said no to notifications for Hakerl
 * - off, on: whether this device is signed up
 */
export type PushState = "unsupported" | "insecure" | "install-first" | "blocked" | "off" | "on";

/** Whether this device could take push at all, before anything is asked. */
export function pushSupport(): Exclude<PushState, "blocked" | "off" | "on"> | "ok" {
  if (!window.isSecureContext) return "insecure";
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    (typeof window.matchMedia === "function" &&
      window.matchMedia("(display-mode: standalone)").matches);
  if (apple && !standalone) return "install-first";
  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    return "unsupported";
  }
  return "ok";
}

/** How long switching on waits for the service worker, which registers after the page loads. */
const WORKER_WAIT_MS = 3000;

/**
 * The service worker of the app; none in development, where it is not registered.
 * @param wait whether to wait a moment for one that is still being registered
 */
async function registration(wait = false): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  const now = await navigator.serviceWorker.getRegistration("/");
  if (now || !wait) return now ?? null;
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) =>
      setTimeout(() => {
        resolve(null);
      }, WORKER_WAIT_MS),
    ),
  ]);
}

async function currentSubscription(): Promise<PushSubscription | null> {
  // Without the permission there is no subscription, and the push service is not asked: where
  // that service is missing, the question alone can block the page (seen in WebKit).
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return null;
  return (await (await registration())?.pushManager.getSubscription()) ?? null;
}

/** The state of push on this device. */
export async function pushState(): Promise<PushState> {
  const support = pushSupport();
  if (support !== "ok") return support;
  if (Notification.permission === "denied") return "blocked";
  return (await currentSubscription()) ? "on" : "off";
}

/** The key of the server as the browser wants it. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

/** A name for this device in the list, e.g. "Chrome auf Android". */
export function deviceLabel(agent = navigator.userAgent): string {
  const browser = agent.includes("Edg/")
    ? "Edge"
    : agent.includes("Firefox/")
      ? "Firefox"
      : agent.includes("Chrome/")
        ? "Chrome"
        : agent.includes("Safari/")
          ? "Safari"
          : "Browser";
  const system = agent.includes("Android")
    ? "Android"
    : /iPhone|iPad|iPod/.test(agent)
      ? "iOS"
      : agent.includes("Windows")
        ? "Windows"
        : agent.includes("Mac OS X")
          ? "macOS"
          : agent.includes("Linux")
            ? "Linux"
            : null;
  return system ? `${browser} auf ${system}` : browser;
}

/** Tells the server about this device, bound to the session of this browser. */
async function register(subscription: PushSubscription): Promise<PushDevice> {
  const json = subscription.toJSON();
  return api<PushDevice>("/push/subscriptions", {
    method: "POST",
    body: { endpoint: json.endpoint, keys: json.keys, label: deviceLabel() },
  });
}

/**
 * Switches push on for this device: asks the browser (only from a click), signs up with the
 * push service and tells the server.
 */
export async function enablePush(config: PushConfig): Promise<PushState> {
  const support = pushSupport();
  if (support !== "ok") return support;
  if (!config.enabled || !config.publicKey) return "off";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
  const worker = await registration(true);
  if (!worker) return "unsupported";
  const subscription =
    (await worker.pushManager.getSubscription()) ??
    (await worker.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(config.publicKey),
    }));
  await register(subscription);
  return "on";
}

/** Switches push off for this device: at the push service and at the server. */
export async function disablePush(devices: readonly PushDevice[]): Promise<PushState> {
  const subscription = await currentSubscription();
  await subscription?.unsubscribe();
  const mine = devices.find((device) => device.current);
  if (mine) await api(`/push/subscriptions/${mine.id}`, { method: "DELETE" });
  return pushState();
}

/**
 * At every start of the app: a device that is signed up in the browser is made known to the
 * server again, for this session. After new keys on the server it signs up anew.
 */
export async function syncPush(config: PushConfig): Promise<void> {
  if (!config.enabled || !config.publicKey || pushSupport() !== "ok") return;
  if (Notification.permission !== "granted") return;
  const worker = await registration();
  let subscription = (await worker?.pushManager.getSubscription()) ?? null;
  if (!worker || !subscription) return;
  const key = subscription.options.applicationServerKey;
  const wanted = keyBytes(config.publicKey);
  const same =
    key !== null &&
    key.byteLength === wanted.byteLength &&
    new Uint8Array(key).every((byte, index) => byte === wanted[index]);
  if (!same) {
    await subscription.unsubscribe();
    subscription = await worker.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: wanted,
    });
  }
  await register(subscription);
}

/**
 * At the start of the app, only where this browser has signed up for push: asks the server
 * for its key and syncs. Elsewhere nothing is asked. Never throws.
 */
export async function syncPushOnStart(): Promise<void> {
  try {
    if (pushSupport() !== "ok" || Notification.permission !== "granted") return;
    if (!(await currentSubscription())) return;
    await syncPush(await api<PushConfig>("/push/config"));
  } catch {
    // The next start tries again; push still works with the old sign-up meanwhile.
  }
}

/** How long signing out waits for the push service. */
const SIGN_OFF_MS = 3000;

/**
 * Signs this browser off at its push service, if it is signed up. Never throws, and never
 * keeps anybody from signing out: a push service that does not answer is left behind. The
 * server drops the device with the session.
 */
export async function signOffPush(): Promise<void> {
  const signOff = async () => {
    try {
      await (await currentSubscription())?.unsubscribe();
    } catch {
      // Without a service worker or push nothing is signed up.
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    signOff(),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SIGN_OFF_MS);
    }),
  ]);
  clearTimeout(timer);
}
