import {
  RECOVERY_CODE_COUNT,
  type RecoveryCodes,
  type TwoFactorPolicy,
  type TwoFactorSetup,
  type TwoFactorStatus,
} from "@hakerl/shared";
import { Inject, Injectable } from "@nestjs/common";

import { SecretBox, SecretBoxError } from "../ai/secret-box.js";
import { type AuditBy, type AuditInput, auditData, recordAudit } from "../audit/audit-entry.js";
import { ApiError } from "../common/api-error.js";
import type { ClientInfo } from "../common/client-info.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveHub } from "../live/live-hub.js";
import type { User } from "../generated/prisma/client.js";
import { verifyPassword } from "./password.js";
import {
  hashRecoveryCode,
  newRecoveryCode,
  newTotpSecret,
  otpauthUri,
  verifyTotp,
} from "./totp.js";

/** The stored rule of the installation: system_settings, key "auth". */
const SETTINGS_KEY = "auth";
/** Separates the key that seals TOTP secrets from every other key derived from APP_SECRET. */
const SECRET_PURPOSE = "hakerl:totp-secret:v1";
/** How long the rule is remembered before it is read again: it is asked on every request. */
const POLICY_TTL_MS = 5000;
/** How long a setup that was begun goes on with the same secret in the same session. */
const SETUP_TTL_MS = 30 * 60_000;

/** A secret that waits for its first code: for which session it was made, and when. */
interface Pending {
  readonly secret: string;
  readonly sessionId: string | null;
  readonly since: number;
}
const packPending = ({ secret, sessionId, since }: Pending) =>
  [secret, sessionId ?? "", String(since)].join(" ");
/** Also reads what was stored before the session stood with it: the secret alone. */
function unpackPending(text: string): Pending {
  const [secret = "", sessionId, since] = text.split(" ");
  return { secret, sessionId: sessionId ?? null, since: Number(since ?? 0) };
}

/**
 * Two-factor sign-in (I4, spec 4.8): a code of an authenticator app on top of the
 * password, and recovery codes for the day the phone is gone.
 *
 * - The secret of the app is stored encrypted (AES-256-GCM, key from APP_SECRET). Without
 *   APP_SECRET no second factor can be set up.
 * - A secret counts only after the user has proved a first code with it.
 * - No code works twice: the step of the last accepted code is stored.
 * - Recovery codes are stored as hashes and shown once; each works one time.
 * - An admin can make the second factor mandatory; in public mode it always is. Then a
 *   session of somebody without one can do nothing but set it up (AuthGuard).
 */
@Injectable()
export class TwoFactorService {
  private readonly box: SecretBox | null;
  private readonly publicMode: boolean;
  private remembered: { requiredBySetting: boolean; until: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) env: Env,
    private readonly live: LiveHub,
  ) {
    this.box = env.APP_SECRET ? new SecretBox(env.APP_SECRET, SECRET_PURPOSE) : null;
    this.publicMode = env.PUBLIC_MODE;
  }

  /** The rule of the installation. */
  async policy(): Promise<TwoFactorPolicy> {
    const now = Date.now();
    if (!this.remembered || this.remembered.until <= now) {
      const row = await this.prisma.systemSetting.findUnique({ where: { key: SETTINGS_KEY } });
      const value: unknown = row?.value;
      const requiredBySetting =
        typeof value === "object" &&
        value !== null &&
        (value as Record<string, unknown>)["twoFactorRequired"] === true;
      this.remembered = { requiredBySetting, until: now + POLICY_TTL_MS };
    }
    const { requiredBySetting } = this.remembered;
    return {
      required: this.publicMode || requiredBySetting,
      requiredBySetting,
      publicMode: this.publicMode,
    };
  }

  /** The switch of the admin. In public mode the second factor stays mandatory either way. */
  async setPolicy(twoFactorRequired: boolean, by: AuditBy = {}): Promise<TwoFactorPolicy> {
    await this.prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({
        where: { key: SETTINGS_KEY },
        create: { key: SETTINGS_KEY, value: { twoFactorRequired } },
        update: { value: { twoFactorRequired } },
      });
      await recordAudit(tx, {
        kind: "TWO_FACTOR_POLICY",
        actorId: by.actorId,
        client: by.client,
        details: { required: twoFactorRequired },
      });
    });
    this.remembered = null;
    return this.policy();
  }

  /** Whether this user has to set up a second factor before doing anything else. */
  async setupRequired(user: Pick<User, "totpEnabledAt">): Promise<boolean> {
    return user.totpEnabledAt === null && (await this.policy()).required;
  }

  async status(user: User): Promise<TwoFactorStatus> {
    const [policy, recoveryCodesLeft] = await Promise.all([
      this.policy(),
      this.prisma.recoveryCode.count({ where: { userId: user.id, usedAt: null } }),
    ]);
    return {
      enabled: user.totpEnabledAt !== null,
      required: policy.required,
      available: this.box !== null,
      recoveryCodesLeft,
    };
  }

  /**
   * Starts setting up a second factor: a new secret that counts once a first code proves it.
   * Replacing a second factor that is in use needs the password again: a browser left open
   * must not be enough to move the second factor to another phone.
   *
   * The first setup goes on with its secret after a reload in the same session: on a phone the
   * browser may load the page anew when the person comes back from the authenticator app, and
   * a new secret would not fit the entry just made there.
   */
  async beginSetup(
    user: User,
    password: string | undefined,
    sessionId: string,
    now = new Date(),
  ): Promise<TwoFactorSetup> {
    const box = this.requireBox();
    if (user.totpEnabledAt !== null) {
      if (password === undefined || !(await verifyPassword(user.passwordHash, password))) {
        throw new ApiError(400, "WRONG_PASSWORD", "The current password is wrong");
      }
    } else if (user.totpPendingSealed !== null) {
      const begun = unpackPending(this.open(box, user.totpPendingSealed));
      if (begun.sessionId === sessionId && now.getTime() - begun.since < SETUP_TTL_MS) {
        return { secret: begun.secret, uri: otpauthUri(begun.secret, user.email) };
      }
    }
    const secret = newTotpSecret();
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        totpPendingSealed: box.seal(packPending({ secret, sessionId, since: now.getTime() })),
      },
    });
    return { secret, uri: otpauthUri(secret, user.email) };
  }

  /**
   * Switches the second factor on (or over to the new secret) with a first code of the app.
   * Makes new recovery codes and signs out every other browser of the user: those sessions
   * were opened without this second factor.
   *
   * @param keepSessionId the session that stays: the one that made the request
   */
  async enable(
    user: User,
    code: string,
    keepSessionId: string,
    client: ClientInfo = {},
    now = new Date(),
  ): Promise<RecoveryCodes> {
    const box = this.requireBox();
    if (user.totpPendingSealed === null) {
      throw new ApiError(409, "TWO_FACTOR_NOT_SET_UP", "No second factor is being set up");
    }
    const { secret } = unpackPending(this.open(box, user.totpPendingSealed));
    const step = verifyTotp(secret, code, now);
    if (step === null) throw new ApiError(400, "INVALID_CODE", "The code is wrong");
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: {
          totpSecretSealed: box.seal(secret),
          totpPendingSealed: null,
          totpEnabledAt: now,
          totpLastStep: step,
        },
      }),
      this.prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
      this.prisma.recoveryCode.createMany({
        data: codes.map((entry) => ({ userId: user.id, codeHash: hashRecoveryCode(entry) })),
      }),
      this.prisma.session.deleteMany({ where: { userId: user.id, id: { not: keepSessionId } } }),
      // Tokens and the calendar address made before the second factor were made without it.
      this.prisma.apiToken.deleteMany({ where: { userId: user.id } }),
      this.prisma.calendarFeed.deleteMany({ where: { userId: user.id } }),
      this.prisma.loginTicket.deleteMany({ where: { userId: user.id } }),
      this.prisma.auditEvent.create({
        data: auditData({
          kind: "TWO_FACTOR_ENABLED",
          actorId: user.id,
          targetUserId: user.id,
          client,
        }),
      }),
    ]);
    this.live.closeUser(user.id, keepSessionId);
    return { recoveryCodes: codes };
  }

  /** Switches the second factor off: with password and a code, and only where it is voluntary. */
  async disable(
    user: User,
    password: string,
    code: string,
    client: ClientInfo = {},
    now = new Date(),
  ): Promise<void> {
    if ((await this.policy()).required) {
      throw new ApiError(403, "TWO_FACTOR_REQUIRED", "The second factor is mandatory here");
    }
    if (user.totpEnabledAt === null) {
      throw new ApiError(409, "TWO_FACTOR_NOT_SET_UP", "No second factor is in use");
    }
    if (!(await verifyPassword(user.passwordHash, password))) {
      throw new ApiError(400, "WRONG_PASSWORD", "The current password is wrong");
    }
    if (!(await this.verify(user.id, code, now))) {
      throw new ApiError(400, "INVALID_CODE", "The code is wrong");
    }
    await this.clear(user.id, false, {
      kind: "TWO_FACTOR_DISABLED",
      actorId: user.id,
      targetUserId: user.id,
      client,
    });
  }

  /** New recovery codes; the old ones stop working. Needs the password. */
  async newRecoveryCodes(
    user: User,
    password: string,
    client: ClientInfo = {},
  ): Promise<RecoveryCodes> {
    if (user.totpEnabledAt === null) {
      throw new ApiError(409, "TWO_FACTOR_NOT_SET_UP", "No second factor is in use");
    }
    if (!(await verifyPassword(user.passwordHash, password))) {
      throw new ApiError(400, "WRONG_PASSWORD", "The current password is wrong");
    }
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
    await this.prisma.$transaction([
      this.prisma.recoveryCode.deleteMany({ where: { userId: user.id } }),
      this.prisma.recoveryCode.createMany({
        data: codes.map((entry) => ({ userId: user.id, codeHash: hashRecoveryCode(entry) })),
      }),
      this.prisma.auditEvent.create({
        data: auditData({
          kind: "RECOVERY_CODES_RENEWED",
          actorId: user.id,
          targetUserId: user.id,
          client,
        }),
      }),
    ]);
    return { recoveryCodes: codes };
  }

  /**
   * Checks the second factor of a user: a code of the app, or a recovery code. A code of the
   * app is accepted once per step; a recovery code once at all. Both are marked as used in
   * the same statement that accepts them, so two requests cannot share one code.
   */
  async verify(userId: string, code: string, now = new Date()): Promise<boolean> {
    return (await this.check(userId, code, now)) !== null;
  }

  /** As verify, and says which kind of code it was: one of the app, or a recovery code. */
  async check(userId: string, code: string, now = new Date()): Promise<"APP" | "RECOVERY" | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { totpSecretSealed: true, totpEnabledAt: true, totpLastStep: true },
    });
    if (!user?.totpSecretSealed || user.totpEnabledAt === null || !this.box) return null;
    const step = verifyTotp(
      this.open(this.box, user.totpSecretSealed),
      code,
      now,
      user.totpLastStep,
    );
    if (step !== null) {
      const { count } = await this.prisma.user.updateMany({
        where: {
          id: userId,
          OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }],
        },
        data: { totpLastStep: step },
      });
      return count === 1 ? "APP" : null;
    }
    const { count } = await this.prisma.recoveryCode.updateMany({
      where: { userId, codeHash: hashRecoveryCode(code), usedAt: null },
      data: { usedAt: now },
    });
    return count === 1 ? "RECOVERY" : null;
  }

  /**
   * Takes the second factor off an account (an admin, for somebody who lost phone and
   * codes) and signs that person out everywhere. Where the second factor is mandatory, the
   * next sign-in leads straight to setting up a new one.
   */
  async reset(userId: string, by: AuditBy = {}): Promise<void> {
    const exists = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!exists) throw new ApiError(404, "NOT_FOUND", "User not found");
    await this.clear(userId, true, {
      kind: "TWO_FACTOR_RESET",
      actorId: by.actorId,
      targetUserId: userId,
      client: by.client,
    });
  }

  /**
   * The same by e-mail address, for the command line: an admin who is locked out has no
   * other admin to ask (`pnpm cli two-factor:reset`).
   *
   * @returns whose second factor was taken off, or null when no account has this address
   */
  async resetByEmail(email: string): Promise<{ name: string; email: string } | null> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      select: { id: true, name: true, email: true },
    });
    if (!user) return null;
    // From the command line: nobody signed in did it, the entry names no actor.
    await this.clear(user.id, true, { kind: "TWO_FACTOR_RESET", targetUserId: user.id });
    return { name: user.name, email: user.email };
  }

  private async clear(userId: string, signOut: boolean, audit?: AuditInput): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          totpSecretSealed: null,
          totpPendingSealed: null,
          totpEnabledAt: null,
          totpLastStep: null,
        },
      }),
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
      this.prisma.loginTicket.deleteMany({ where: { userId } }),
      ...(signOut
        ? [
            this.prisma.session.deleteMany({ where: { userId } }),
            this.prisma.apiToken.deleteMany({ where: { userId } }),
            this.prisma.calendarFeed.deleteMany({ where: { userId } }),
            // Passkeys count as a second factor (I13): they go with it.
            this.prisma.passkey.deleteMany({ where: { userId } }),
          ]
        : []),
      ...(audit ? [this.prisma.auditEvent.create({ data: auditData(audit) })] : []),
    ]);
    if (signOut) this.live.closeUser(userId);
  }

  private requireBox(): SecretBox {
    if (!this.box) {
      throw new ApiError(
        409,
        "SECRET_MISSING",
        "APP_SECRET is not set on the server; without it no second factor can be stored",
      );
    }
    return this.box;
  }

  private open(box: SecretBox, sealed: string): string {
    try {
      return box.open(sealed);
    } catch (error) {
      if (!(error instanceof SecretBoxError)) throw error;
      // APP_SECRET has changed: the stored second factor cannot be used any more.
      throw new ApiError(
        409,
        "SECRET_MISSING",
        "The stored second factor cannot be read; APP_SECRET has changed. An admin has to reset it.",
      );
    }
  }
}
