/** Query keys shared between settings pages. */
export const USERS_KEY = ["admin", "users"] as const;
/** The own access tokens (F5). */
export const TOKENS_KEY = ["api-tokens"] as const;
/** The own calendar subscription (F4). */
export const CALENDAR_FEED_KEY = ["calendar-feed"] as const;
/** The own calendars of other programs (F8): the list, and below it the appointments of today. */
export const EXTERNAL_CALENDARS_KEY = ["external-calendars"] as const;
/** Webhooks (F5): the admin's switch, whether they are allowed, and the own ones. */
export const WEBHOOK_SETTINGS_KEY = ["admin", "webhook-settings"] as const;
export const WEBHOOK_STATUS_KEY = ["webhooks", "status"] as const;
export const WEBHOOKS_KEY = ["webhooks", "list"] as const;
