import { z } from "zod";

import type { PushSettingsInfo } from "./push.js";

/**
 * Einstellungen → System (spec 8), for admins only: the address of the app, for the
 * links in mails and Teams messages, and the mail server for the notifications by e-mail (D4).
 */

/** How the connection to the mail server is protected: TLS from the start, or STARTTLS. */
export const MAIL_SECURITIES = ["TLS", "STARTTLS"] as const;
export type MailSecurity = (typeof MAIL_SECURITIES)[number];

/** The mail server as the admin sees it. The password itself never leaves the server. */
export interface MailSettingsInfo {
  readonly host: string;
  readonly port: number;
  readonly security: MailSecurity;
  /** The user name at the mail server; null when it takes mail without signing in. */
  readonly user: string | null;
  readonly hasPassword: boolean;
  /** The last four characters of the password, to recognise it. */
  readonly passwordHint: string | null;
  readonly fromName: string;
  readonly fromAddress: string;
}

/** GET /api/system. */
export interface SystemInfo {
  /** The version of Hakerl that runs, e.g. "1.2.0". */
  readonly version: string;
  /** The address under which people open Hakerl, e.g. "https://hakerl.example.at". */
  readonly publicUrl: string | null;
  readonly mail: MailSettingsInfo | null;
  /** Push messages (D5). */
  readonly push: PushSettingsInfo;
  /** Whether APP_SECRET is set: without it no password and no push key can be stored. */
  readonly secretConfigured: boolean;
}

/** An address with http or https, without path, query or fragment; stored as its origin. */
const publicUrl = z
  .string()
  .trim()
  .max(255)
  .refine((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === "https:" || url.protocol === "http:") &&
        url.username === "" &&
        url.password === "" &&
        (url.pathname === "/" || url.pathname === "") &&
        url.search === "" &&
        url.hash === "" &&
        !value.includes("?") &&
        !value.includes("#")
      );
    } catch {
      return false;
    }
  }, "An address with http or https and without a path")
  .transform((value) => new URL(value).origin);

/** PUT /api/system/app. */
export const updateAppSettingsSchema = z.strictObject({ publicUrl });
export type UpdateAppSettingsRequest = z.infer<typeof updateAppSettingsSchema>;

/** A host name or an IPv4 address; nothing that could be a path or carry an option. */
export const hostNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(/^(?!-)[A-Za-z0-9-]{1,63}(\.(?!-)[A-Za-z0-9-]{1,63})*$/, "A host name");

/**
 * PUT /api/system/mail: the whole mail server at once. `password` left out keeps the stored
 * one, null removes it; without a user there is no password.
 */
export const updateMailSettingsSchema = z.strictObject({
  host: hostNameSchema,
  port: z.number().int().min(1).max(65_535),
  security: z.enum(MAIL_SECURITIES),
  user: z.string().trim().min(1).max(254).nullable(),
  password: z.string().min(1).max(500).nullable().optional(),
  fromName: z.string().trim().min(1).max(100),
  fromAddress: z.email().max(254),
});
export type UpdateMailSettingsRequest = z.infer<typeof updateMailSettingsSchema>;

/** POST /api/system/mail/test: whether the test mail reached the mail server. */
export interface MailTestResult {
  /** The address it went to: the admin's own. */
  readonly to: string;
}
