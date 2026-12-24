import { z } from "zod";

/**
 * Webhooks (F5): Hakerl tells another system, such as n8n, that something happened to a task.
 * An event carries only ids, its kind and its time; who wants more reads it with an access
 * token, so the rights of the moment of reading apply. spec 4.15.
 */
export const WEBHOOK_EVENTS = [
  "task.created",
  "task.changed",
  "task.done",
  "task.reopened",
  "task.column",
  "task.moved",
  "task.trashed",
  "task.restored",
  "comment.created",
  "project.created",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const WEBHOOKS_PER_USER = 10;
/** Hosts in the own network the admin may allow. */
export const WEBHOOK_INTERNAL_HOSTS_MAX = 20;
/** Tries of one delivery, and the waits between them in minutes. */
export const WEBHOOK_RETRY_MINUTES = [1, 5, 30, 120] as const;
/** After so many failures in a row a webhook switches itself off. */
export const WEBHOOK_FAILURES_TO_DISABLE = 20;
/** Test events one user may send within a minute. */
export const WEBHOOK_TESTS_PER_MINUTE = 5;

/** A host name or an IPv4 address of the own network, as the admin allows it. */
const internalHost = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(253)
  .regex(/^(?!-)[a-z0-9-]{1,63}(\.(?!-)[a-z0-9-]{1,63})*$/, "A host name");

/** Einstellungen → System: whether webhooks are allowed, and hosts in the own network. */
export interface WebhookSettingsInfo {
  readonly enabled: boolean;
  readonly internalHosts: readonly string[];
}

/** PUT /api/system/webhooks */
export const updateWebhookSettingsSchema = z.strictObject({
  enabled: z.boolean(),
  internalHosts: z
    .array(internalHost)
    .max(WEBHOOK_INTERNAL_HOSTS_MAX)
    .transform((hosts) => [...new Set(hosts)]),
});
export type UpdateWebhookSettingsRequest = z.input<typeof updateWebhookSettingsSchema>;

const events = z
  .array(z.enum(WEBHOOK_EVENTS))
  .min(1)
  .transform((list) => WEBHOOK_EVENTS.filter((event) => list.includes(event)));

/** POST /api/webhooks: a new webhook; the password (and the code of a second factor) again. */
export const createWebhookSchema = z.strictObject({
  url: z.string().trim().min(1).max(2000),
  /** One project, or null for all projects the user sees. */
  projectId: z.uuid().nullable(),
  events,
  password: z.string().min(1).max(500),
  code: z.string().trim().min(1).max(64).optional(),
});
export type CreateWebhookRequest = z.input<typeof createWebhookSchema>;

/** PATCH /api/webhooks/:id: switch on or off, or other events. */
export const updateWebhookSchema = z.strictObject({
  active: z.boolean().optional(),
  events: events.optional(),
});
export type UpdateWebhookRequest = z.input<typeof updateWebhookSchema>;

/** A webhook as its owner sees it: never the address in full, never the secret. */
export interface WebhookInfo {
  readonly id: string;
  /** The host of the address, to tell webhooks apart. */
  readonly host: string;
  /** The last four characters of the address. */
  readonly hint: string;
  readonly projectId: string | null;
  readonly events: readonly WebhookEvent[];
  readonly active: boolean;
  /** Failures in a row since the last delivery that went through. */
  readonly failures: number;
  /** When it switched itself off after too many failures, or null. */
  readonly disabledAt: string | null;
  readonly lastSuccessAt: string | null;
  /** The reason of the last failure, without address or content, e.g. "webhook 404". */
  readonly lastError: string | null;
  readonly createdAt: string;
}

/** The answer to a new webhook: the secret for the signature, this one time. */
export interface CreatedWebhook {
  readonly secret: string;
  readonly webhook: WebhookInfo;
}

export const WEBHOOK_DELIVERY_STATES = ["PENDING", "SENT", "FAILED", "DROPPED"] as const;
export type WebhookDeliveryState = (typeof WEBHOOK_DELIVERY_STATES)[number];

/** One delivery of an event, as the owner of the webhook sees it. */
export interface WebhookDeliveryInfo {
  readonly id: string;
  readonly event: WebhookEvent | "ping";
  readonly state: WebhookDeliveryState;
  readonly attempts: number;
  readonly createdAt: string;
  readonly sentAt: string | null;
  readonly lastError: string | null;
}

/** What a webhook receives: only ids, the kind and the time. */
export interface WebhookPayload {
  /** The id of the delivery; the same on every try. */
  readonly id: string;
  readonly event: WebhookEvent | "ping";
  /** When it happened, ISO 8601. */
  readonly occurredAt: string;
  readonly taskId: string | null;
  readonly projectId: string | null;
  /** Who did it, or null (the system, or a person who is gone). */
  readonly actorId: string | null;
}
