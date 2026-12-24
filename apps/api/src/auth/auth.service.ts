import { randomBytes } from "node:crypto";

import {
  type CurrentUser,
  languageOf,
  LOGIN_LOCK_MINUTES,
  LOGIN_FAILURES,
  type LoginFailure,
  LOGIN_TICKET_MINUTES,
  MAX_FAILED_LOGINS,
  type SessionInfo,
  SIGN_IN_METHODS,
  SIGN_INS_SHOWN,
  type SignInEntry,
  type SignInMethod,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";

import { auditData, recordAudit } from "../audit/audit-entry.js";
import { ApiError } from "../common/api-error.js";
import type { ClientInfo } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveHub } from "../live/live-hub.js";
import type { Session, User } from "../generated/prisma/client.js";
import type { SessionAuth } from "./auth.decorators.js";
import { hashPassword, verifyPassword } from "./password.js";
import { hashSessionToken, newSessionToken, SESSION_IDLE_MS } from "./session-cookie.js";
import { TwoFactorService } from "./two-factor.service.js";

/** How the first step of a sign-in went: "PASSWORD" unless it says otherwise. */
function methodOf(value: unknown): SignInMethod {
  return SIGN_IN_METHODS.find((entry) => entry === value) ?? "PASSWORD";
}

/** The method in the details of the audit log; left out for a password, as before F2. */
function methodDetail(method: SignInMethod): { method?: SignInMethod } {
  return method === "PASSWORD" ? {} : { method };
}

/** lastUsedAt is refreshed at most this often, to avoid a write on every request. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
export type { ClientInfo } from "../common/client-info.js";

export function toCurrentUser(user: User): CurrentUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    initials: user.initials,
    role: user.role,
    mustChangePassword: user.mustChangePassword,
    timezone: user.timezone,
    language: languageOf(user.language),
    theme: {
      template: user.themeTemplate,
      mode: user.themeMode,
      background: user.themeBackground,
      blur: user.themeBlur,
    },
    effectsEnabled: user.effectsEnabled,
    soundsEnabled: user.soundsEnabled,
    afterHoursGuard: user.afterHoursGuard,
    singleKeyShortcuts: user.singleKeyShortcuts,
    aiTone: user.aiTone,
  };
}

@Injectable()
export class AuthService {
  /**
   * Verified for unknown addresses, so that the response time does not reveal which accounts
   * exist. Computed once; nobody knows the matching password.
   */
  private readonly dummyHash = hashPassword(randomBytes(24).toString("base64url"));

  constructor(
    private readonly prisma: PrismaService,
    private readonly twoFactor: TwoFactorService,
    private readonly live: LiveHub,
  ) {}

  /**
   * Checks the credentials (spec 4.8). Without a second factor this opens a session.
   * With one it opens nothing yet: the answer is a ticket for the second step
   * (completeLogin), and the session comes with the right code.
   *
   * Unknown address and wrong password give the same answer. After five wrong passwords in a row
   * the account is locked for 15 minutes; during that time even the right password is refused.
   */
  async login(
    email: string,
    password: string,
    client: ClientInfo,
  ): Promise<{ token: string; user: User } | { ticket: string }> {
    const now = new Date();
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
    });

    if (!user) {
      await verifyPassword(await this.dummyHash, password);
      // Neither an account nor the address typed: only that it happened, and from where.
      await this.failed(null, "UNKNOWN_ADDRESS", client);
      throw new ApiError(401, "INVALID_CREDENTIALS", "E-mail address or password is wrong");
    }
    if (user.lockedUntil && user.lockedUntil > now) {
      await this.failed(user.id, "LOCKED", client);
      throw new ApiError(429, "ACCOUNT_LOCKED", "Too many failed sign-ins, try again later", {
        retryAfterSeconds: Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 1000),
      });
    }
    if (!(await verifyPassword(user.passwordHash, password))) {
      await this.recordFailedLogin(user.id, now, "PASSWORD", client);
      throw new ApiError(401, "INVALID_CREDENTIALS", "E-mail address or password is wrong");
    }
    // Only someone who knows the password learns that the account is blocked.
    if (user.disabledAt) {
      await this.failed(user.id, "BLOCKED", client);
      throw new ApiError(403, "ACCOUNT_DISABLED", "This account is blocked");
    }

    if (user.totpEnabledAt !== null) {
      // The password alone opens nothing: a ticket for the second step, valid for minutes.
      return this.issueTicket(user.id, "PASSWORD", now);
    }
    return this.openSession(user.id, client, false);
  }

  /**
   * The rest of a sign-in after another way in has proved who it is, so far the Microsoft
   * account (F2). Everything after the password applies as with a password: a locked or
   * blocked account is refused, a second factor asks for its code, and the duties to change
   * the password or to set up the second factor stay. Nothing here counts as a failed
   * password.
   */
  async signInWith(
    user: User,
    method: Exclude<SignInMethod, "PASSWORD">,
    client: ClientInfo,
  ): Promise<{ token: string; user: User } | { ticket: string }> {
    await this.checkOpen(user, method, client);
    if (user.totpEnabledAt !== null) return this.issueTicket(user.id, method, new Date());
    return this.openSession(user.id, client, false, false, method);
  }

  /**
   * The rest of a sign-in with a passkey (I13). The device has checked the person itself, so
   * it counts as two factors and no code is asked for. The duties stay: to change a temporary
   * password, and to set up the second factor for the sign-in with the password.
   */
  async signInWithPasskey(user: User, client: ClientInfo): Promise<{ token: string; user: User }> {
    await this.checkOpen(user, "PASSKEY", client);
    return this.openSession(user.id, client, true, false, "PASSKEY");
  }

  /** Refuses a locked or blocked account that another way in has named. */
  private async checkOpen(user: User, method: SignInMethod, client: ClientInfo): Promise<void> {
    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) {
      await this.failed(user.id, "LOCKED", client, method);
      throw new ApiError(429, "ACCOUNT_LOCKED", "Too many failed sign-ins, try again later", {
        retryAfterSeconds: Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 1000),
      });
    }
    if (user.disabledAt) {
      await this.failed(user.id, "BLOCKED", client, method);
      throw new ApiError(403, "ACCOUNT_DISABLED", "This account is blocked");
    }
  }

  /** A ticket for the second step of a sign-in, valid for minutes. */
  private async issueTicket(
    userId: string,
    method: SignInMethod,
    now: Date,
  ): Promise<{ ticket: string }> {
    const ticket = newSessionToken();
    await this.prisma.$transaction([
      this.prisma.loginTicket.deleteMany({ where: { expiresAt: { lt: now } } }),
      this.prisma.loginTicket.create({
        data: {
          userId,
          tokenHash: hashSessionToken(ticket),
          expiresAt: new Date(now.getTime() + LOGIN_TICKET_MINUTES * 60 * 1000),
          method,
        },
      }),
    ]);
    return { ticket };
  }

  /**
   * The second step of a sign-in: the ticket of the first step and a code of the
   * authenticator app, or a recovery code. A wrong code counts like a wrong password; the
   * fifth in a row locks the account.
   */
  async completeLogin(
    ticket: string | undefined,
    code: string,
    client: ClientInfo,
  ): Promise<{ token: string; user: User }> {
    const now = new Date();
    const pending = ticket
      ? await this.prisma.loginTicket.findUnique({
          where: { tokenHash: hashSessionToken(ticket) },
          include: { user: true },
        })
      : null;
    if (!pending || pending.expiresAt <= now) {
      throw new ApiError(401, "LOGIN_EXPIRED", "The sign-in has to be started again");
    }
    const { user } = pending;
    const method = methodOf(pending.method);
    if (user.lockedUntil && user.lockedUntil > now) {
      await this.failed(user.id, "LOCKED", client, method);
      throw new ApiError(429, "ACCOUNT_LOCKED", "Too many failed sign-ins, try again later", {
        retryAfterSeconds: Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 1000),
      });
    }
    if (user.disabledAt) {
      await this.failed(user.id, "BLOCKED", client, method);
      throw new ApiError(403, "ACCOUNT_DISABLED", "This account is blocked");
    }
    const factor = await this.twoFactor.check(user.id, code, now);
    if (factor === null) {
      await this.recordFailedLogin(user.id, now, "CODE", client, method);
      throw new ApiError(401, "INVALID_CODE", "The code is wrong");
    }
    // The ticket has done its work; it opens no second session.
    const { count } = await this.prisma.loginTicket.deleteMany({ where: { id: pending.id } });
    if (count === 0)
      throw new ApiError(401, "LOGIN_EXPIRED", "The sign-in has to be started again");
    return this.openSession(user.id, client, true, factor === "RECOVERY", method);
  }

  private async openSession(
    userId: string,
    client: ClientInfo,
    secondFactor: boolean,
    recoveryCode = false,
    method: SignInMethod = "PASSWORD",
  ): Promise<{ token: string; user: User }> {
    const token = newSessionToken();
    const [updated] = await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { failedLoginCount: 0, lockedUntil: null },
      }),
      this.prisma.session.create({
        data: {
          userId,
          tokenHash: hashSessionToken(token),
          ip: client.ip?.slice(0, 64) ?? null,
          userAgent: client.userAgent?.slice(0, 300) ?? null,
        },
      }),
      this.prisma.auditEvent.create({
        data: auditData({
          kind: "LOGIN_SUCCEEDED",
          actorId: userId,
          targetUserId: userId,
          client,
          details: { secondFactor, ...methodDetail(method) },
        }),
      }),
      ...(recoveryCode
        ? [
            this.prisma.auditEvent.create({
              data: auditData({
                kind: "RECOVERY_CODE_USED",
                actorId: userId,
                targetUserId: userId,
                client,
              }),
            }),
          ]
        : []),
    ]);
    return { token, user: updated };
  }

  /**
   * Counts a wrong password or code; the fifth one in a row locks the account and restarts the
   * count. Both go into the audit log (I5).
   */
  private async recordFailedLogin(
    userId: string,
    now: Date,
    reason: Extract<LoginFailure, "PASSWORD" | "CODE">,
    client: ClientInfo,
    method: SignInMethod = "PASSWORD",
  ): Promise<void> {
    const { failedLoginCount } = await this.prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    await this.failed(userId, reason, client, method);
    if (failedLoginCount >= MAX_FAILED_LOGINS) {
      await this.prisma.$transaction([
        this.prisma.user.update({
          where: { id: userId },
          data: {
            failedLoginCount: 0,
            lockedUntil: new Date(now.getTime() + LOGIN_LOCK_MINUTES * 60 * 1000),
          },
        }),
        this.prisma.auditEvent.create({
          data: auditData({
            kind: "ACCOUNT_LOCKED",
            targetUserId: userId,
            client,
            details: { minutes: LOGIN_LOCK_MINUTES },
          }),
        }),
      ]);
    }
  }

  /**
   * A failed sign-in in the audit log, written on its own before the refusal goes back. The
   * person trying is not known to be the account's owner: the account is only the target.
   */
  async failed(
    userId: string | null,
    reason: LoginFailure,
    client: ClientInfo,
    method: SignInMethod = "PASSWORD",
  ): Promise<void> {
    await recordAudit(this.prisma, {
      kind: "LOGIN_FAILED",
      targetUserId: userId,
      client,
      details: { reason, ...methodDetail(method) },
    });
  }

  /**
   * Resolves a session token. Returns null for unknown or expired sessions and for blocked
   * accounts. Sessions expire after 30 days without use; every use extends them.
   */
  async authenticate(token: string): Promise<SessionAuth | null> {
    const now = Date.now();
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      include: { user: true },
    });
    if (!session) return null;

    const { user, ...plain } = session;
    if (now - session.lastUsedAt.getTime() > SESSION_IDLE_MS) {
      await this.prisma.session.deleteMany({ where: { id: session.id } });
      return null;
    }
    if (user.disabledAt) return null;

    if (now - session.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
      const lastUsedAt = new Date(now);
      await this.prisma.session.updateMany({ where: { id: session.id }, data: { lastUsedAt } });
      return { user, session: { ...plain, lastUsedAt } };
    }
    return { user, session: plain };
  }

  async logout(auth: SessionAuth, client: ClientInfo): Promise<void> {
    const sessionId = auth.session.id;
    await this.prisma.$transaction([
      this.prisma.session.deleteMany({ where: { id: sessionId } }),
      this.prisma.auditEvent.create({
        data: auditData({
          kind: "LOGOUT",
          actorId: auth.user.id,
          targetUserId: auth.user.id,
          client,
        }),
      }),
    ]);
    // The live connections of this browser end with the session (D6).
    this.live.closeSession(sessionId);
  }

  /**
   * Replaces the password. Clears the "must change" flag and signs out every other browser of
   * this user, so a stolen session does not survive a password change.
   */
  async changePassword(
    auth: SessionAuth,
    currentPassword: string,
    newPassword: string,
    client: ClientInfo,
  ): Promise<User> {
    if (!(await verifyPassword(auth.user.passwordHash, currentPassword))) {
      throw new ApiError(400, "WRONG_PASSWORD", "The current password is wrong");
    }
    if (currentPassword === newPassword) {
      throw new ApiError(
        400,
        "PASSWORD_UNCHANGED",
        "The new password must differ from the old one",
      );
    }
    const passwordHash = await hashPassword(newPassword);
    const [user] = await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: auth.user.id },
        data: { passwordHash, mustChangePassword: false },
      }),
      this.prisma.session.deleteMany({
        where: { userId: auth.user.id, id: { not: auth.session.id } },
      }),
      // A new password ends every access token (F5) and the calendar address (F4) as well.
      this.prisma.apiToken.deleteMany({ where: { userId: auth.user.id } }),
      this.prisma.calendarFeed.deleteMany({ where: { userId: auth.user.id } }),
      this.prisma.auditEvent.create({
        data: auditData({
          kind: "PASSWORD_CHANGED",
          actorId: auth.user.id,
          targetUserId: auth.user.id,
          client,
        }),
      }),
    ]);
    this.live.closeUser(auth.user.id, auth.session.id);
    return user;
  }

  /** The user's own sessions, newest use first. */
  async listSessions(auth: SessionAuth): Promise<SessionInfo[]> {
    const sessions = await this.prisma.session.findMany({
      where: { userId: auth.user.id, lastUsedAt: { gt: new Date(Date.now() - SESSION_IDLE_MS) } },
      orderBy: { lastUsedAt: "desc" },
    });
    return sessions.map((session: Session) => ({
      id: session.id,
      createdAt: session.createdAt.toISOString(),
      lastUsedAt: session.lastUsedAt.toISOString(),
      ip: session.ip,
      userAgent: session.userAgent,
      current: session.id === auth.session.id,
    }));
  }

  /**
   * The own last sign-ins (I5): successful, failed and locks, newest first. A failed one of
   * an unknown address is nobody's; an account sees only the attempts at itself.
   */
  async signIns(userId: string): Promise<SignInEntry[]> {
    const rows = await this.prisma.auditEvent.findMany({
      where: {
        targetUserId: userId,
        kind: { in: ["LOGIN_SUCCEEDED", "LOGIN_FAILED", "ACCOUNT_LOCKED"] },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: SIGN_INS_SHOWN,
    });
    return rows.map((row) => {
      const details = row.details as { reason?: unknown; method?: unknown } | null;
      return {
        id: row.id,
        at: row.createdAt.toISOString(),
        kind: row.kind as SignInEntry["kind"],
        reason: LOGIN_FAILURES.find((entry) => entry === details?.reason) ?? null,
        method: methodOf(details?.method),
        ip: row.ip,
        userAgent: row.userAgent,
      };
    });
  }

  /** Ends one of the user's own sessions. Sessions of other users are reported as not found. */
  async revokeSession(auth: SessionAuth, sessionId: string, client: ClientInfo): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.session.deleteMany({
        where: { id: sessionId, userId: auth.user.id },
      });
      if (count === 0) {
        throw new ApiError(404, "NOT_FOUND", "Session not found");
      }
      await recordAudit(tx, {
        kind: "SESSION_REVOKED",
        actorId: auth.user.id,
        targetUserId: auth.user.id,
        client,
      });
    });
    this.live.closeSession(sessionId);
  }
}
