import {
  API_TOKEN_PATTERN,
  API_TOKEN_PREFIX,
  API_TOKEN_REQUESTS_PER_MINUTE,
  API_TOKENS_PER_USER,
  type ApiTokenInfo,
  type CreatedApiToken,
  type CreateApiTokenRequest,
  type createApiTokenSchema,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";
import type { z } from "zod";

import { auditData, recordAudit } from "../audit/audit-entry.js";
import { ApiError } from "../common/api-error.js";
import type { ClientInfo } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import type { ApiToken, User } from "../generated/prisma/client.js";
import { verifyPassword } from "./password.js";
import { hashSessionToken, newSessionToken } from "./session-cookie.js";
import { TwoFactorService } from "./two-factor.service.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** lastUsedAt is refreshed at most this often, as for sessions. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
/** A refused token is written to the audit log at most once a minute. */
const REFUSAL_NOTE_MS = 60 * 1000;

/** Why a token did not open the door; the audit log keeps it. */
export type TokenRefusal =
  | "EXPIRED"
  | "BLOCKED"
  | "READ_ONLY"
  | "NOT_ALLOWED"
  | "PLAIN_HTTP"
  | "PASSWORD_CHANGE"
  | "TWO_FACTOR_SETUP"
  | "RATE_LIMITED";

function toInfo(token: ApiToken): ApiTokenInfo {
  return {
    id: token.id,
    name: token.name,
    hint: token.hint,
    readOnly: token.readOnly,
    createdAt: token.createdAt.toISOString(),
    lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
    expiresAt: token.expiresAt.toISOString(),
  };
}

/**
 * Personal access tokens (F5, plan step 5). A token is made only with a
 * session and the password again (and the code of a second factor, where there is one), so
 * that a stolen session cannot make one that lasts. It acts as its user with the role
 * "Mitglied", expires after at most a year, and ends where all sessions of the user end.
 */
@Injectable()
export class ApiTokensService {
  /** Requests per token in the running minute: [start of the minute, count]. */
  private readonly requests = new Map<string, [number, number]>();
  /** When a refusal of a token was last written to the audit log. */
  private readonly noted = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly twoFactor: TwoFactorService,
  ) {}

  async list(userId: string, now = new Date()): Promise<ApiTokenInfo[]> {
    const tokens = await this.prisma.apiToken.findMany({
      where: { userId, expiresAt: { gt: now } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return tokens.map(toInfo);
  }

  /**
   * @param user the account as the request found it
   * @param sessionId the session that asks; the token is only made while it still exists
   */
  async create(
    user: User,
    sessionId: string,
    input: z.output<typeof createApiTokenSchema> | CreateApiTokenRequest,
    client: ClientInfo,
    now = new Date(),
  ): Promise<CreatedApiToken> {
    if (!(await verifyPassword(user.passwordHash, input.password))) {
      throw new ApiError(400, "WRONG_PASSWORD", "The current password is wrong");
    }
    if (user.totpEnabledAt !== null) {
      if (!input.code || !(await this.twoFactor.verify(user.id, input.code, now))) {
        throw new ApiError(400, "INVALID_CODE", "The code is wrong");
      }
    }
    const secret = `${API_TOKEN_PREFIX}${newSessionToken()}`;
    const days = input.days ?? 90;
    const token = await this.prisma.$transaction(async (tx) => {
      // One user's tokens one after the other: the limit holds for two requests at once. The
      // lock also orders this against everything that ends all tokens (a block, a new password,
      // a second factor): each changes this row and deletes the tokens in one transaction. So
      // the account is read again under the lock; the checks above used the row the request
      // found, which may be older by the time of an Argon2 run.
      const [row] = await tx.$queryRaw<
        { password_hash: string; totp_enabled_at: Date | null; disabled_at: Date | null }[]
      >`SELECT password_hash, totp_enabled_at, disabled_at FROM users
        WHERE id = ${user.id}::uuid FOR UPDATE`;
      const session = await tx.session.count({ where: { id: sessionId, userId: user.id } });
      if (row?.disabled_at !== null || session === 0) {
        throw new ApiError(401, "UNAUTHENTICATED", "Sign-in required");
      }
      if (row.password_hash !== user.passwordHash) {
        throw new ApiError(400, "WRONG_PASSWORD", "The current password is wrong");
      }
      if ((row.totp_enabled_at?.getTime() ?? null) !== (user.totpEnabledAt?.getTime() ?? null)) {
        throw new ApiError(400, "INVALID_CODE", "The code is wrong");
      }
      const count = await tx.apiToken.count({ where: { userId: user.id, expiresAt: { gt: now } } });
      if (count >= API_TOKENS_PER_USER) {
        throw new ApiError(400, "TOO_MANY_TOKENS", "Too many access tokens");
      }
      const made = await tx.apiToken.create({
        data: {
          userId: user.id,
          name: input.name.trim(),
          tokenHash: hashSessionToken(secret),
          hint: secret.slice(-4),
          readOnly: input.readOnly,
          expiresAt: new Date(now.getTime() + days * DAY_MS),
        },
      });
      await recordAudit(tx, {
        kind: "API_TOKEN_CREATED",
        actorId: user.id,
        targetUserId: user.id,
        client,
        details: { tokenId: made.id, readOnly: made.readOnly, days },
      });
      return made;
    });
    return { token: secret, info: toInfo(token) };
  }

  /** Ends one of the user's own tokens; tokens of others are not found. */
  async revoke(userId: string, tokenId: string, client: ClientInfo): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.apiToken.deleteMany({ where: { id: tokenId, userId } });
      if (count === 0) throw new ApiError(404, "NOT_FOUND", "Token not found");
      await recordAudit(tx, {
        kind: "API_TOKEN_REVOKED",
        actorId: userId,
        targetUserId: userId,
        client,
        details: { tokenId },
      });
    });
  }

  /**
   * The token and its user for a Bearer secret; null for anything unknown. An expired token
   * and one of a blocked account are refused as unknown, after a note in the audit log.
   */
  async authenticate(
    secret: string,
    client: ClientInfo,
    now = new Date(),
  ): Promise<{ user: User; token: ApiToken } | null> {
    if (!API_TOKEN_PATTERN.test(secret)) return null;
    const token = await this.prisma.apiToken.findUnique({
      where: { tokenHash: hashSessionToken(secret) },
      include: { user: true },
    });
    if (!token) return null;
    const { user, ...plain } = token;
    if (plain.expiresAt <= now) {
      await this.refused(plain, "EXPIRED", client, now);
      return null;
    }
    if (user.disabledAt) {
      await this.refused(plain, "BLOCKED", client, now);
      return null;
    }
    if (!plain.lastUsedAt || now.getTime() - plain.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
      await this.prisma.apiToken.updateMany({ where: { id: plain.id }, data: { lastUsedAt: now } });
    }
    return { user, token: plain };
  }

  /** Counts a request of a token; false once the minute's share is used up. */
  allow(tokenId: string, now = Date.now()): boolean {
    const minute = now - (now % 60_000);
    const [start, count] = this.requests.get(tokenId) ?? [minute, 0];
    const next: [number, number] = start === minute ? [start, count + 1] : [minute, 1];
    this.requests.set(tokenId, next);
    // Old minutes go: the map holds at most the tokens of the running minute.
    if (this.requests.size > 10_000) {
      for (const [id, [at]] of this.requests) if (at !== minute) this.requests.delete(id);
    }
    return next[1] <= API_TOKEN_REQUESTS_PER_MINUTE;
  }

  /** Writes a refusal of a known token to the audit log, at most once a minute per token. */
  async refused(
    token: Pick<ApiToken, "id" | "userId">,
    reason: TokenRefusal,
    client: ClientInfo,
    now = new Date(),
  ): Promise<void> {
    const key = `${token.id}:${reason}`;
    const last = this.noted.get(key);
    if (last !== undefined && now.getTime() - last < REFUSAL_NOTE_MS) return;
    this.noted.set(key, now.getTime());
    await this.prisma.auditEvent.create({
      data: auditData({
        kind: "API_TOKEN_REFUSED",
        targetUserId: token.userId,
        client,
        details: { tokenId: token.id, reason },
      }),
    });
  }
}
