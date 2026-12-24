import {
  MAIL_SECURITIES,
  type MailSettingsInfo,
  type PushConfig,
  type PushSettingsInfo,
  type SystemInfo,
  type UpdateAppSettingsRequest,
  type UpdateMailSettingsRequest,
  type UpdatePushSettingsRequest,
} from "@hakerl/shared";
import { Inject, Injectable } from "@nestjs/common";
import { generateVAPIDKeys } from "web-push";
import { z } from "zod";

import { SecretBox, SecretBoxError } from "../ai/secret-box.js";
import { ApiError } from "../common/api-error.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import { CHANNEL_SETTING_KEYS } from "../notifications/notification-prefs.js";
import { APP_VERSION } from "./version.js";

/**
 * The keys in system_settings: the same that tell the channel for e-mail that it is set up
 * (notification-prefs.ts).
 */
const [MAIL_KEY, APP_KEY] = CHANNEL_SETTING_KEYS.email;
const [PUSH_KEY] = CHANNEL_SETTING_KEYS.push;
/** Separates the key of the mail password from other uses of APP_SECRET. */
const PASSWORD_PURPOSE = "hakerl:smtp-password:v1";
/** The same for the private key of the push messages. */
const VAPID_PURPOSE = "hakerl:vapid-private:v1";

const pushSchema = z.object({
  enabled: z.boolean(),
  publicKey: z.string(),
  /** The private VAPID key, sealed with SecretBox; never the key itself. */
  privateSealed: z.string(),
  subject: z.string(),
});
type StoredPush = z.infer<typeof pushSchema>;

/** What the push sender needs: the keys with the private one in the clear. */
export interface PushKeys {
  readonly publicKey: string;
  readonly privateKey: string;
  readonly subject: string;
}

const appSchema = z.object({ publicUrl: z.string() });
const mailSchema = z.object({
  host: z.string(),
  port: z.number().int(),
  security: z.enum(MAIL_SECURITIES),
  user: z.string().nullable(),
  /** The password, sealed with SecretBox; never the password itself. */
  passwordSealed: z.string().nullable(),
  passwordHint: z.string().nullable(),
  fromName: z.string(),
  fromAddress: z.string(),
});
type StoredMail = z.infer<typeof mailSchema>;

/** What the mail sender needs: the server with the password in the clear. */
export interface MailTransportSettings {
  readonly host: string;
  readonly port: number;
  readonly security: StoredMail["security"];
  readonly user: string | null;
  readonly password: string | null;
  readonly fromName: string;
  readonly fromAddress: string;
}

/**
 * Einstellungen → System (spec 8): the address of the app and the mail server (D4).
 * The password of the mail server is sealed with a key from APP_SECRET before it is stored,
 * and it leaves this service only through mailTransport(), for the mail sender.
 */
@Injectable()
export class SystemSettingsService {
  private readonly box: SecretBox | null;
  private readonly vapidBox: SecretBox | null;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) env: Env,
  ) {
    this.box = env.APP_SECRET ? new SecretBox(env.APP_SECRET, PASSWORD_PURPOSE) : null;
    this.vapidBox = env.APP_SECRET ? new SecretBox(env.APP_SECRET, VAPID_PURPOSE) : null;
  }

  /** The address of the app, e.g. "https://hakerl.example.at"; null until it is set. */
  async publicUrl(): Promise<string | null> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: APP_KEY } });
    // A value of another form counts as not set.
    return (row && appSchema.safeParse(row.value).data?.publicUrl) ?? null;
  }

  private async storedMail(): Promise<StoredMail | null> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: MAIL_KEY } });
    return (row && mailSchema.safeParse(row.value).data) ?? null;
  }

  private async storedPush(): Promise<StoredPush | null> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: PUSH_KEY } });
    return (row && pushSchema.safeParse(row.value).data) ?? null;
  }

  /** The settings for the admin. Never the password, never the private key. */
  async info(): Promise<SystemInfo> {
    const [publicUrl, mail, push] = await Promise.all([
      this.publicUrl(),
      this.storedMail(),
      this.pushInfo(),
    ]);
    return {
      version: APP_VERSION,
      publicUrl,
      mail: mail ? describe(mail) : null,
      push,
      secretConfigured: this.box !== null,
    };
  }

  private async pushInfo(): Promise<PushSettingsInfo> {
    const [push, devices] = await Promise.all([
      this.storedPush(),
      this.prisma.pushSubscription.count(),
    ]);
    return {
      enabled: push?.enabled ?? false,
      publicKey: push?.publicKey ?? null,
      subject: push?.subject ?? null,
      devices,
    };
  }

  /** For the browsers (D5): whether push is on, and the public key to sign up with. */
  async pushConfig(): Promise<PushConfig> {
    const push = await this.storedPush();
    return push?.enabled
      ? { enabled: true, publicKey: push.publicKey }
      : { enabled: false, publicKey: null };
  }

  /**
   * Switches push on or off and sets the contact. The first time it is switched on, the
   * server makes its pair of keys; that needs APP_SECRET for the private one.
   *
   * @param adminEmail the contact the push services get unless another one is given
   */
  async setPush(changes: UpdatePushSettingsRequest, adminEmail: string): Promise<SystemInfo> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hakerl:system-push'))`;
      const row = await tx.systemSetting.findUnique({ where: { key: PUSH_KEY } });
      const current = (row && pushSchema.safeParse(row.value).data) ?? null;
      if (!current && changes.enabled !== true) return;
      const next: StoredPush = current
        ? {
            ...current,
            ...(changes.enabled === undefined ? {} : { enabled: changes.enabled }),
            ...(changes.subject === undefined ? {} : { subject: changes.subject }),
          }
        : {
            enabled: true,
            ...this.freshKeys(),
            subject: changes.subject ?? `mailto:${adminEmail}`,
          };
      await tx.systemSetting.upsert({
        where: { key: PUSH_KEY },
        create: { key: PUSH_KEY, value: next },
        update: { value: next },
      });
    });
    return this.info();
  }

  /** New keys: every device signed up with the old ones is removed and must sign up again. */
  async renewPushKeys(): Promise<SystemInfo> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hakerl:system-push'))`;
      const row = await tx.systemSetting.findUnique({ where: { key: PUSH_KEY } });
      const current = (row && pushSchema.safeParse(row.value).data) ?? null;
      if (!current) throw new ApiError(409, "PUSH_NOT_SET_UP", "Push is not set up");
      const next: StoredPush = { ...current, ...this.freshKeys() };
      await tx.systemSetting.update({ where: { key: PUSH_KEY }, data: { value: next } });
      await tx.pushSubscription.deleteMany();
    });
    return this.info();
  }

  private freshKeys(): Pick<StoredPush, "publicKey" | "privateSealed"> {
    const box = this.vapidBox;
    if (!box) {
      throw new ApiError(
        409,
        "PUSH_SECRET_MISSING",
        "APP_SECRET is not set on the server; the push keys cannot be stored",
      );
    }
    const keys = generateVAPIDKeys();
    return { publicKey: keys.publicKey, privateSealed: box.seal(keys.privateKey) };
  }

  /**
   * The keys with the private one in the clear, for the push sender only; null while push is
   * off. A key that cannot be read any more (APP_SECRET was changed) is refused with its own
   * code: new keys are needed then.
   */
  async pushKeys(): Promise<PushKeys | null> {
    const push = await this.storedPush();
    if (!push?.enabled) return null;
    try {
      if (!this.vapidBox) throw new SecretBoxError("APP_SECRET is not set");
      return {
        publicKey: push.publicKey,
        privateKey: this.vapidBox.open(push.privateSealed),
        subject: push.subject,
      };
    } catch (error) {
      if (!(error instanceof SecretBoxError)) throw error;
      throw new ApiError(
        409,
        "PUSH_KEY_UNREADABLE",
        "The stored push key cannot be read; APP_SECRET has changed. Make new keys.",
      );
    }
  }

  async setApp(changes: UpdateAppSettingsRequest): Promise<SystemInfo> {
    await this.prisma.systemSetting.upsert({
      where: { key: APP_KEY },
      create: { key: APP_KEY, value: { publicUrl: changes.publicUrl } },
      update: { value: { publicUrl: changes.publicUrl } },
    });
    return this.info();
  }

  /**
   * Stores the mail server. Two admins who save at the same time do not mix their fields:
   * the changes run one after the other.
   */
  async setMail(changes: UpdateMailSettingsRequest): Promise<SystemInfo> {
    const box = this.box;
    if (changes.password && changes.user !== null && !box) {
      throw new ApiError(
        409,
        "MAIL_SECRET_MISSING",
        "APP_SECRET is not set on the server; the password cannot be stored",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hakerl:system-mail'))`;
      const row = await tx.systemSetting.findUnique({ where: { key: MAIL_KEY } });
      const current = row ? mailSchema.parse(row.value) : null;
      // Without a user there is nothing to sign in with: no password either.
      const keep = changes.user !== null && changes.password === undefined;
      // The stored password goes only to the server it was given for: with another server,
      // port, encryption or user it has to be typed again, or it would go somewhere new.
      const sameTarget =
        current !== null &&
        current.host === changes.host &&
        current.port === changes.port &&
        current.security === changes.security &&
        current.user === changes.user;
      if (keep && current?.passwordSealed && !sameTarget) {
        throw new ApiError(
          400,
          "MAIL_PASSWORD_REQUIRED",
          "The server changed: the password has to be given again",
        );
      }
      const password =
        changes.user === null || changes.password === null
          ? { passwordSealed: null, passwordHint: null }
          : keep
            ? {
                passwordSealed: current?.passwordSealed ?? null,
                passwordHint: current?.passwordHint ?? null,
              }
            : {
                passwordSealed: box?.seal(changes.password ?? "") ?? null,
                passwordHint: hintOf(changes.password ?? ""),
              };
      const next: StoredMail = {
        host: changes.host,
        port: changes.port,
        security: changes.security,
        user: changes.user,
        ...password,
        fromName: changes.fromName,
        fromAddress: changes.fromAddress,
      };
      await tx.systemSetting.upsert({
        where: { key: MAIL_KEY },
        create: { key: MAIL_KEY, value: next },
        update: { value: next },
      });
    });
    return this.info();
  }

  /** Forgets the mail server: no more mails go out. */
  async removeMail(): Promise<SystemInfo> {
    await this.prisma.systemSetting.deleteMany({ where: { key: MAIL_KEY } });
    return this.info();
  }

  /**
   * The mail server with the password in the clear, for the mail sender only; null when none
   * is set up. A password that cannot be read any more (APP_SECRET was changed) is refused
   * with its own code.
   */
  async mailTransport(): Promise<MailTransportSettings | null> {
    const mail = await this.storedMail();
    if (!mail) return null;
    let password: string | null = null;
    if (mail.passwordSealed !== null) {
      try {
        if (!this.box) throw new SecretBoxError("APP_SECRET is not set");
        password = this.box.open(mail.passwordSealed);
      } catch (error) {
        if (!(error instanceof SecretBoxError)) throw error;
        throw new ApiError(
          409,
          "MAIL_PASSWORD_UNREADABLE",
          "The stored mail password cannot be read; APP_SECRET has changed. Enter it again.",
        );
      }
    }
    return {
      host: mail.host,
      port: mail.port,
      security: mail.security,
      user: mail.user,
      password,
      fromName: mail.fromName,
      fromAddress: mail.fromAddress,
    };
  }
}

/**
 * The last four characters, to recognise a password: only of one long enough that they give
 * little of it away.
 */
function hintOf(password: string): string | null {
  return password.length >= HINT_FROM ? password.slice(-4) : null;
}

/** From this length on a password shows its last four characters. */
const HINT_FROM = 12;

function describe(mail: StoredMail): MailSettingsInfo {
  return {
    host: mail.host,
    port: mail.port,
    security: mail.security,
    user: mail.user,
    hasPassword: mail.passwordSealed !== null,
    passwordHint: mail.passwordHint,
    fromName: mail.fromName,
    fromAddress: mail.fromAddress,
  };
}
