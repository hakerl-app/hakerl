import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockApi } from "@/test/api-mock";

import {
  deviceLabel,
  disablePush,
  enablePush,
  pushState,
  pushSupport,
  signOffPush,
  syncPush,
} from "./push";

// Push on this device (D5) against a stand-in of the browser: Notification, the service
// worker and its PushManager. No push service is reached.

const KEY =
  "BPm3NnSq-ddk7y4zMKbqPfe0SAzdj7wvBUBEmcL5cnnJcOKdNTXJpfWpZ-wFBoI2MAyRu7wx-7H4YcLu2iw7x5Y";
const OTHER =
  "BMzNVVf3kq3IvlEFxS8qzmMsH0Sb7vxFwnBXWbmkL8XonHVSHImi5AL0dwXJmxe0nQ7R8qTo13qRWjl_jS1r0Eg";

class FakeSubscription {
  unsubscribed = false;
  readonly endpoint: string;
  readonly options: { applicationServerKey: ArrayBuffer | null };
  constructor(endpoint: string, options: { applicationServerKey: ArrayBuffer | null }) {
    this.endpoint = endpoint;
    this.options = options;
  }
  toJSON() {
    return { endpoint: this.endpoint, keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) } };
  }
  unsubscribe() {
    this.unsubscribed = true;
    manager.current = null;
    return Promise.resolve(true);
  }
}

const manager = {
  current: null as FakeSubscription | null,
  made: 0,
  getSubscription: () => Promise.resolve(manager.current),
  subscribe: (options: { applicationServerKey: Uint8Array }) => {
    manager.made += 1;
    const key = options.applicationServerKey;
    manager.current = new FakeSubscription(
      `https://fcm.googleapis.com/fcm/send/${String(manager.made)}`,
      {
        applicationServerKey: key.buffer.slice(
          key.byteOffset,
          key.byteOffset + key.byteLength,
        ) as ArrayBuffer,
      },
    );
    return Promise.resolve(manager.current);
  },
};
let permission: NotificationPermission = "default";
let answer: NotificationPermission = "granted";

beforeEach(() => {
  manager.current = null;
  manager.made = 0;
  permission = "default";
  answer = "granted";
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  vi.stubGlobal("PushManager", function PushManager() {
    // Only its presence counts.
  });
  // The permission is read anew every time, as the browser's is.
  const notification = function Notification() {
    // Only its two statics count.
  };
  Object.defineProperty(notification, "permission", { get: () => permission });
  Object.defineProperty(notification, "requestPermission", {
    value: () => {
      permission = answer;
      return Promise.resolve(answer);
    },
  });
  vi.stubGlobal("Notification", notification);
  Object.defineProperty(navigator, "serviceWorker", {
    value: { getRegistration: () => Promise.resolve({ pushManager: manager }) },
    configurable: true,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("push on this device (D5)", () => {
  it("names why it cannot be used", () => {
    expect(pushSupport()).toBe("ok");
    Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
    expect(pushSupport()).toBe("insecure");
    Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1",
    );
    expect(pushSupport()).toBe("install-first");
    vi.restoreAllMocks();
    vi.stubGlobal("PushManager", undefined);
    Reflect.deleteProperty(window, "PushManager");
    expect(pushSupport()).toBe("unsupported");
  });

  it("asks the browser, signs up with the push service and tells the server", async () => {
    const { calls } = mockApi({
      handler: (call) =>
        call.path === "/push/subscriptions" && call.method === "POST"
          ? { body: { id: "d1", label: "x", createdAt: "", lastSuccessAt: null, current: true } }
          : undefined,
    });
    expect(await pushState()).toBe("off");
    expect(await enablePush({ enabled: true, publicKey: KEY })).toBe("on");
    expect(await pushState()).toBe("on");
    expect(calls).toContainEqual({
      method: "POST",
      path: "/push/subscriptions",
      body: {
        endpoint: "https://fcm.googleapis.com/fcm/send/1",
        keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
        label: deviceLabel(),
      },
    });
  });

  it("says so when the person says no, and asks nothing while push is off", async () => {
    const { calls } = mockApi();
    answer = "denied";
    expect(await enablePush({ enabled: true, publicKey: KEY })).toBe("blocked");
    expect(await pushState()).toBe("blocked");
    expect(await enablePush({ enabled: false, publicKey: null })).toBe("off");
    expect(manager.made).toBe(0);
    expect(calls.filter((call) => call.path === "/push/subscriptions")).toEqual([]);
  });

  it("signs off at the push service and at the server", async () => {
    const { calls } = mockApi({
      handler: (call) => (call.method === "DELETE" ? { status: 204 } : undefined),
    });
    await manager.subscribe({ applicationServerKey: new Uint8Array(65) });
    permission = "granted";
    expect(
      await disablePush([
        { id: "d1", label: null, createdAt: "", lastSuccessAt: null, current: false },
        { id: "d2", label: null, createdAt: "", lastSuccessAt: null, current: true },
      ]),
    ).toBe("off");
    expect(calls).toContainEqual({
      method: "DELETE",
      path: "/push/subscriptions/d2",
      body: undefined,
    });
    expect(manager.current).toBeNull();
  });

  it("signs off at the push service only when signing out, and never fails", async () => {
    const { calls } = mockApi();
    permission = "granted";
    await manager.subscribe({ applicationServerKey: new Uint8Array(65) });
    await signOffPush();
    expect(manager.current).toBeNull();
    // The server drops the device with the session: nothing is sent to it.
    expect(calls.filter((call) => call.path.startsWith("/push"))).toEqual([]);
    // Without a service worker it does nothing, and says nothing.
    Object.defineProperty(navigator, "serviceWorker", {
      value: { getRegistration: () => Promise.reject(new Error("kein Worker")) },
      configurable: true,
    });
    await expect(signOffPush()).resolves.toBeUndefined();
  });

  it("does not ask the push service without the permission", async () => {
    const asked = vi.fn(() => Promise.resolve({ pushManager: manager }));
    Object.defineProperty(navigator, "serviceWorker", {
      value: { getRegistration: asked },
      configurable: true,
    });
    await signOffPush();
    expect(await pushState()).toBe("off");
    expect(asked).not.toHaveBeenCalled();
  });

  it("does not wait for a push service that never answers", async () => {
    vi.useFakeTimers();
    try {
      permission = "granted";
      Object.defineProperty(navigator, "serviceWorker", {
        value: { getRegistration: () => new Promise(() => undefined) },
        configurable: true,
      });
      const done = vi.fn();
      void signOffPush().then(done);
      await vi.advanceTimersByTimeAsync(2900);
      expect(done).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(done).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("at the start: tells the server again, and signs up anew after new keys", async () => {
    const { calls } = mockApi({
      handler: (call) => (call.method === "POST" ? { body: {} } : undefined),
    });
    permission = "granted";
    await enablePush({ enabled: true, publicKey: KEY });
    await syncPush({ enabled: true, publicKey: KEY });
    expect(manager.made).toBe(1);
    await syncPush({ enabled: true, publicKey: OTHER });
    expect(manager.made).toBe(2);
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(3);
  });

  it("names the device by its browser and system", () => {
    expect(
      deviceLabel(
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
      ),
    ).toBe("Chrome auf Android");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Firefox/133.0")).toBe(
      "Firefox auf Windows",
    );
  });
});
