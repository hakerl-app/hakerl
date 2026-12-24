import { z } from "zod";

/**
 * Push messages on the user's devices (D5). The browser signs up with its push service and
 * hands Hakerl an address there; Hakerl sends to that address only.
 */

/**
 * The push services a device may be signed up with: the one place that names them. An address
 * elsewhere is refused, so that no user can make the server send requests to an inner address
 * (SSRF). An entry with a dot in front stands for its subdomains.
 */
export const PUSH_SERVICE_HOSTS = [
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
  ".push.apple.com",
  ".notify.windows.com",
] as const;

/** Whether an address is https, on port 443, at one of the known push services. */
export function isPushServiceUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOSTS.some((entry) =>
    entry.startsWith(".") ? host.endsWith(entry) && host.length > entry.length : host === entry,
  );
}

/** GET /api/push/config: whether the admin has switched push on, and the key for the browser. */
export interface PushConfig {
  readonly enabled: boolean;
  /** The public VAPID key (base64url), for PushManager.subscribe. */
  readonly publicKey: string | null;
}

/** One device of the user, as the list in the settings shows it. */
export interface PushDevice {
  readonly id: string;
  readonly label: string | null;
  readonly createdAt: string;
  readonly lastSuccessAt: string | null;
  /** Signed up from the session of this request: "Dieses Gerät". */
  readonly current: boolean;
}

const base64url = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+={0,2}$/);

/** POST /api/push/subscriptions: what PushSubscription.toJSON() gives, and a name. */
export const pushSubscriptionSchema = z.strictObject({
  endpoint: z
    .string()
    .max(2048)
    .refine(isPushServiceUrl, "An address at a known push service, with https"),
  keys: z.object({
    /** The public key of the device: a point on P-256, 65 bytes. */
    p256dh: base64url(86, 88),
    /** The secret of the device for the encryption: 16 bytes. */
    auth: base64url(22, 24),
  }),
  label: z.string().trim().max(100).optional(),
});
export type PushSubscriptionRequest = z.infer<typeof pushSubscriptionSchema>;

/** Push as the admin sees it under Einstellungen → System. The private key never leaves. */
export interface PushSettingsInfo {
  readonly enabled: boolean;
  readonly publicKey: string | null;
  /** The contact the push services get, "mailto:…" or "https://…". */
  readonly subject: string | null;
  /** How many devices are signed up. */
  readonly devices: number;
}

/** PUT /api/system/push. */
export const updatePushSettingsSchema = z.strictObject({
  enabled: z.boolean().optional(),
  subject: z
    .string()
    .trim()
    .max(255)
    .refine(
      (value) =>
        /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || /^https:\/\/[^\s/]+/.test(value),
      "mailto: with an address, or https://",
    )
    .optional(),
});
export type UpdatePushSettingsRequest = z.infer<typeof updatePushSettingsSchema>;
