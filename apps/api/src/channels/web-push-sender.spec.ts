import { describe, expect, it, vi } from "vitest";
import type * as WebPush from "web-push";

import type { PushKeys, SystemSettingsService } from "../system/system-settings.service.js";
import { ChannelNotSetUpError, SendFailure } from "./senders.js";

// The push sender (D5) with web-push replaced: no message leaves the test.

const sendNotification = vi.fn();
vi.mock("web-push", async (original) => ({
  ...(await original<typeof WebPush>()),
  sendNotification: (...args: unknown[]) => sendNotification(...args) as Promise<unknown>,
}));
const { WebPushError } = await import("web-push");
const { WebPushSender } = await import("./web-push-sender.js");

const KEYS: PushKeys = { publicKey: "pub", privateKey: "priv", subject: "mailto:a@b.at" };
const system = (keys: PushKeys | null) =>
  ({ pushKeys: () => Promise.resolve(keys) }) as unknown as SystemSettingsService;
const TARGET = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  keys: { p256dh: "p", auth: "a" },
};
const MESSAGE = { title: "Hakerl", body: "Text", url: "/tasks/1", notificationId: "n", tag: "t" };

describe("WebPushSender (D5)", () => {
  it("sends with the keys, a day to live and a time limit", async () => {
    sendNotification.mockResolvedValueOnce({ statusCode: 201 });
    expect(await new WebPushSender(system(KEYS)).send(TARGET, MESSAGE)).toBe("sent");
    expect(sendNotification).toHaveBeenCalledWith(TARGET, JSON.stringify(MESSAGE), {
      TTL: 86_400,
      timeout: 10_000,
      vapidDetails: { subject: "mailto:a@b.at", publicKey: "pub", privateKey: "priv" },
    });
  });

  it("says a device is gone on 404 and 410, and names any other status", async () => {
    const sender = new WebPushSender(system(KEYS));
    for (const status of [404, 410]) {
      sendNotification.mockRejectedValueOnce(
        new WebPushError("weg", status, {}, "", TARGET.endpoint),
      );
      expect(await sender.send(TARGET, MESSAGE)).toBe("gone");
    }
    sendNotification.mockRejectedValueOnce(new WebPushError("voll", 429, {}, "", TARGET.endpoint));
    await expect(sender.send(TARGET, MESSAGE)).rejects.toEqual(new SendFailure("push 429"));
  });

  it("reaches no address that is not a known push service, and nothing while push is off", async () => {
    sendNotification.mockClear();
    const sender = new WebPushSender(system(KEYS));
    expect(await sender.send({ ...TARGET, endpoint: "https://10.0.0.1/push" }, MESSAGE)).toBe(
      "gone",
    );
    await expect(new WebPushSender(system(null)).send(TARGET, MESSAGE)).rejects.toBeInstanceOf(
      ChannelNotSetUpError,
    );
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
