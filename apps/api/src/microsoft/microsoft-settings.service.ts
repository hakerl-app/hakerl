import type { MicrosoftLoginInfo, UpdateMicrosoftLoginRequest } from "@hakerl/shared";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { z } from "zod";

import { SecretBox, SecretBoxError } from "../ai/secret-box.js";
import { ApiError } from "../common/api-error.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import { SystemSettingsService } from "../system/system-settings.service.js";

/** The key in system_settings. */
const KEY = "microsoft-login";
/** Separates the key of the client secret from other uses of APP_SECRET. */
const SECRET_PURPOSE = "hakerl:microsoft-secret:v1";
/** Where Microsoft sends people back to, below the address of the app. */
export const MICROSOFT_CALLBACK_PATH = "/api/auth/microsoft/callback";
/** From this length on a secret shows its last four characters. */
const HINT_FROM = 12;

const storedSchema = z.object({
  enabled: z.boolean(),
  tenantId: z.string(),
  clientId: z.string(),
  /** The client secret, sealed with SecretBox; never the secret itself. */
  secretSealed: z.string().nullable(),
  secretHint: z.string().nullable(),
});
type Stored = z.infer<typeof storedSchema>;

/** What the sign-in needs: the app in Entra ID with its secret in the clear. */
export interface MicrosoftConfig {
  readonly tenantId: string;
  readonly clientId: string;
  readonly clientSecret: string;
  /** The address of the callback, as registered with the app in Entra ID. */
  readonly redirectUri: string;
}

/**
 * Einstellungen → System, "Anmeldung mit Microsoft" (F2, spec 4.21): the directory,
 * the app in Entra ID and its client secret. The secret is sealed with a key from APP_SECRET
 * before it is stored and leaves this service only through config(), for the sign-in.
 */
@Injectable()
export class MicrosoftSettingsService {
  private readonly logger = new Logger("Microsoft");
  private readonly box: SecretBox | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly system: SystemSettingsService,
    @Inject(ENV) env: Env,
  ) {
    this.box = env.APP_SECRET ? new SecretBox(env.APP_SECRET, SECRET_PURPOSE) : null;
  }

  private async stored(): Promise<Stored | null> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: KEY } });
    // A value of another form counts as not set.
    return (row && storedSchema.safeParse(row.value).data) ?? null;
  }

  private async redirectUri(): Promise<string | null> {
    const base = await this.system.publicUrl();
    return base ? `${base}${MICROSOFT_CALLBACK_PATH}` : null;
  }

  async info(): Promise<MicrosoftLoginInfo> {
    const [stored, redirectUri] = await Promise.all([this.stored(), this.redirectUri()]);
    return {
      enabled: stored?.enabled ?? false,
      tenantId: stored?.tenantId ?? null,
      clientId: stored?.clientId ?? null,
      hasSecret: stored?.secretSealed != null,
      secretHint: stored?.secretHint ?? null,
      redirectUri,
    };
  }

  /**
   * Stores the settings. A secret that is kept goes only to the app it was given for: with
   * another directory or app it has to be typed again. Switching on needs the address of the
   * app (for the callback), APP_SECRET and a secret. Two admins who save at the same time do
   * not mix their fields: the changes run one after the other.
   */
  async set(changes: UpdateMicrosoftLoginRequest): Promise<MicrosoftLoginInfo> {
    const box = this.box;
    if (changes.clientSecret !== undefined && !box) {
      throw new ApiError(
        409,
        "MICROSOFT_SECRET_MISSING",
        "APP_SECRET is not set on the server; the client secret cannot be stored",
      );
    }
    if (changes.enabled && (await this.redirectUri()) === null) {
      throw new ApiError(
        409,
        "MICROSOFT_NEEDS_PUBLIC_URL",
        "Set the address of the app first: Microsoft sends people back to it",
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hakerl:system-microsoft'))`;
      const row = await tx.systemSetting.findUnique({ where: { key: KEY } });
      const current = (row && storedSchema.safeParse(row.value).data) ?? null;
      const sameApp =
        current !== null &&
        current.tenantId === changes.tenantId &&
        current.clientId === changes.clientId;
      if (changes.clientSecret === undefined && current?.secretSealed && !sameApp) {
        throw new ApiError(
          400,
          "MICROSOFT_SECRET_REQUIRED",
          "The directory or the app changed: the client secret has to be given again",
        );
      }
      const secret =
        changes.clientSecret !== undefined && box
          ? {
              secretSealed: box.seal(changes.clientSecret),
              secretHint:
                changes.clientSecret.length >= HINT_FROM ? changes.clientSecret.slice(-4) : null,
            }
          : {
              secretSealed: current?.secretSealed ?? null,
              secretHint: current?.secretHint ?? null,
            };
      if (changes.enabled && secret.secretSealed === null) {
        throw new ApiError(
          400,
          "MICROSOFT_SECRET_REQUIRED",
          "The sign-in with Microsoft needs the client secret of the app",
        );
      }
      const next: Stored = {
        enabled: changes.enabled,
        tenantId: changes.tenantId,
        clientId: changes.clientId,
        ...secret,
      };
      await tx.systemSetting.upsert({
        where: { key: KEY },
        create: { key: KEY, value: next },
        update: { value: next },
      });
    });
    return this.info();
  }

  /** Forgets the settings: nobody signs in with Microsoft any more. Connections stay. */
  async remove(): Promise<MicrosoftLoginInfo> {
    await this.prisma.systemSetting.deleteMany({ where: { key: KEY } });
    return this.info();
  }

  /**
   * The settings with the secret in the clear, for the sign-in only; null when the sign-in
   * with Microsoft is off or not complete. A secret that cannot be read any more (APP_SECRET
   * was changed) also gives null, with a line in the log.
   */
  async config(): Promise<MicrosoftConfig | null> {
    const [stored, redirectUri] = await Promise.all([this.stored(), this.redirectUri()]);
    if (!stored?.enabled || stored.secretSealed === null || redirectUri === null) return null;
    try {
      if (!this.box) throw new SecretBoxError("APP_SECRET is not set");
      return {
        tenantId: stored.tenantId,
        clientId: stored.clientId,
        clientSecret: this.box.open(stored.secretSealed),
        redirectUri,
      };
    } catch (error) {
      if (!(error instanceof SecretBoxError)) throw error;
      this.logger.warn(
        "The client secret of the sign-in with Microsoft cannot be read; APP_SECRET has changed. Enter it again.",
      );
      return null;
    }
  }

  /**
   * The directory, the app and its secret for "Verbindung prüfen" (I12), also while the sign-in
   * is still switched off. Says what is missing.
   */
  async forCheck(): Promise<Omit<MicrosoftConfig, "redirectUri">> {
    const stored = await this.stored();
    if (stored?.secretSealed == null) {
      throw new ApiError(409, "MICROSOFT_NOT_SET_UP", "The sign-in with Microsoft is not set up");
    }
    try {
      if (!this.box) throw new SecretBoxError("APP_SECRET is not set");
      const clientSecret = this.box.open(stored.secretSealed);
      return { tenantId: stored.tenantId, clientId: stored.clientId, clientSecret };
    } catch (error) {
      if (!(error instanceof SecretBoxError)) throw error;
      throw new ApiError(
        409,
        "MICROSOFT_SECRET_UNREADABLE",
        "The client secret cannot be read; APP_SECRET has changed. Enter it again.",
      );
    }
  }

  /** Whether the login page offers the sign-in with Microsoft. */
  async available(): Promise<boolean> {
    return (await this.config()) !== null;
  }
}
