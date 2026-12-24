import type { MicrosoftLink, MicrosoftLoginError } from "@hakerl/shared";
import { randomBytes } from "node:crypto";

import { Inject, Injectable, Logger } from "@nestjs/common";
import { z } from "zod";

import { auditData, recordAudit } from "../audit/audit-entry.js";
import { SecretBox, SecretBoxError } from "../ai/secret-box.js";
import { AuthService } from "../auth/auth.service.js";
import { hashPassword } from "../auth/password.js";
import { ApiError } from "../common/api-error.js";
import type { ClientInfo } from "../common/client-info.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import type { User } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { MicrosoftOidc, MicrosoftRefusedError } from "./microsoft-oidc.js";
import { MicrosoftSettingsService } from "./microsoft-settings.service.js";

/** Separates the key of the cookie between start and callback from other uses of APP_SECRET. */
const FLOW_PURPOSE = "hakerl:microsoft-flow:v1";
/** How long the way to Microsoft and back may take. */
export const MICROSOFT_FLOW_MINUTES = 10;

const flowSchema = z.object({
  state: z.string(),
  nonce: z.string(),
  verifier: z.string(),
  /** The page to open after the sign-in: an own path. */
  from: z.string(),
  /** When the sign-in started, in milliseconds. */
  at: z.number(),
});

/** A sign-in with Microsoft that ends on the login page with this reason. */
export class MicrosoftLoginFailure extends Error {
  override readonly name = "MicrosoftLoginFailure";

  constructor(readonly code: MicrosoftLoginError) {
    super(code);
  }
}

/** Where the start sends the browser, and the sealed value of the cookie for the callback. */
export interface MicrosoftStartResult {
  readonly url: string;
  readonly cookie: string;
}

export type MicrosoftFinishResult =
  | { readonly token: string; readonly user: User; readonly from: string }
  | { readonly ticket: string; readonly from: string };

/**
 * The sign-in with a Microsoft account (F2, spec 4.21). Microsoft takes the place of
 * the password, nothing else: the account has to exist, and AuthService.signInWith applies
 * every rule after the password (lock, block, second factor).
 *
 * The account is found by the fixed id of the Microsoft account ("oid") once they are
 * connected; the first time by its address, which has to be the sign-in name of an account
 * that is not connected yet. Hakerl never creates an account here.
 */
@Injectable()
export class MicrosoftLoginService {
  private readonly logger = new Logger("Microsoft");
  private readonly box: SecretBox | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: MicrosoftSettingsService,
    private readonly oidc: MicrosoftOidc,
    private readonly auth: AuthService,
    private readonly live: LiveEventsService,
    @Inject(ENV) env: Env,
  ) {
    this.box = env.APP_SECRET ? new SecretBox(env.APP_SECRET, FLOW_PURPOSE) : null;
  }

  /** Starts a sign-in: the address at Microsoft and what the callback needs to check it. */
  async start(from: string): Promise<MicrosoftStartResult> {
    const settings = await this.settings.config();
    if (!settings || !this.box) throw new MicrosoftLoginFailure("MICROSOFT_DISABLED");
    let started;
    try {
      started = await this.oidc.start(settings);
    } catch (error) {
      this.logger.warn(`The sign-in with Microsoft could not start: ${String(error)}`);
      throw new MicrosoftLoginFailure("MICROSOFT_FAILED");
    }
    const cookie = this.box.seal(
      JSON.stringify({
        state: started.state,
        nonce: started.nonce,
        verifier: started.verifier,
        from,
        at: Date.now(),
      } satisfies z.infer<typeof flowSchema>),
    );
    return { url: started.url, cookie };
  }

  /** The page the cookie of a sign-in names, when it can be read; for the way back on errors. */
  fromOf(cookie: string | undefined): string | null {
    return this.flowOf(cookie)?.from ?? null;
  }

  private flowOf(cookie: string | undefined): z.infer<typeof flowSchema> | null {
    if (!cookie || !this.box) return null;
    try {
      return flowSchema.parse(JSON.parse(this.box.open(cookie)));
    } catch (error) {
      if (error instanceof SecretBoxError || error instanceof SyntaxError) return null;
      if (error instanceof z.ZodError) return null;
      throw error;
    }
  }

  /**
   * The callback: checks the answer of Microsoft against the cookie of the start, finds the
   * account and signs it in, or hands out the ticket for the second factor.
   */
  async finish(
    query: URLSearchParams,
    cookie: string | undefined,
    client: ClientInfo,
  ): Promise<MicrosoftFinishResult> {
    const settings = await this.settings.config();
    if (!settings) throw new MicrosoftLoginFailure("MICROSOFT_DISABLED");
    const flow = this.flowOf(cookie);
    if (!flow || Date.now() - flow.at > MICROSOFT_FLOW_MINUTES * 60 * 1000) {
      throw new MicrosoftLoginFailure("LOGIN_EXPIRED");
    }
    let identity;
    try {
      identity = await this.oidc.finish(settings, query, flow);
    } catch (error) {
      if (!(error instanceof MicrosoftRefusedError)) throw error;
      this.logger.warn(`A sign-in with Microsoft was refused: ${error.message}`);
      throw new MicrosoftLoginFailure("MICROSOFT_FAILED");
    }

    const user = await this.account(identity.oid, identity.addresses, client);
    let result;
    try {
      result = await this.auth.signInWith(user, "MICROSOFT", client);
    } catch (error) {
      const code = error instanceof ApiError ? codeOf(error) : null;
      if (code === "ACCOUNT_LOCKED" || code === "ACCOUNT_DISABLED") {
        throw new MicrosoftLoginFailure(code);
      }
      throw error;
    }
    await this.connect(user, identity.oid, identity.addresses[0] ?? null, client);
    if (user.mustChangePassword) await this.dropTemporaryPassword(user.id);
    return { ...result, from: flow.from };
  }

  /**
   * Microsoft has proven who signs in: a temporary password from an admin is not needed any
   * more and stops working, instead of waiting to be replaced. Nobody knows the new one; an
   * admin hands out a new temporary password when the person wants to sign in with a password.
   */
  private async dropTemporaryPassword(userId: string): Promise<void> {
    const passwordHash = await hashPassword(randomBytes(32).toString("base64url"));
    await this.prisma.user.updateMany({
      where: { id: userId, mustChangePassword: true },
      data: { passwordHash, mustChangePassword: false },
    });
  }

  /** The account of a Microsoft account: by its id, else by its address. */
  private async account(oid: string, addresses: readonly string[], client: ClientInfo) {
    const connected = await this.prisma.user.findUnique({ where: { microsoftOid: oid } });
    if (connected) return connected;
    for (const email of addresses) {
      const user = await this.prisma.user.findUnique({ where: { email } });
      if (!user) continue;
      if (user.microsoftOid !== null) {
        // Connected to another Microsoft account: the address alone never moves it.
        await this.auth.failed(user.id, "MICROSOFT_OTHER_ACCOUNT", client, "MICROSOFT");
        throw new MicrosoftLoginFailure("MICROSOFT_OTHER_ACCOUNT");
      }
      return user;
    }
    // Neither an account nor the address: only that it happened, and from where.
    await this.auth.failed(null, "MICROSOFT_NO_ACCOUNT", client, "MICROSOFT");
    throw new MicrosoftLoginFailure("MICROSOFT_NO_ACCOUNT");
  }

  /**
   * Stores the connection after the first sign-in, or the newer address of the Microsoft
   * account. When two first sign-ins race, the first one wins; the other account stays as it
   * was.
   */
  private async connect(
    user: User,
    oid: string,
    name: string | null,
    client: ClientInfo,
  ): Promise<void> {
    if (user.microsoftOid === oid) {
      if (name !== null && name !== user.microsoftName) {
        await this.prisma.user.update({ where: { id: user.id }, data: { microsoftName: name } });
      }
      return;
    }
    const linked = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.user
        .updateMany({
          where: { id: user.id, microsoftOid: null },
          data: { microsoftOid: oid, microsoftName: name, microsoftLinkedAt: new Date() },
        })
        // Another account took this Microsoft account a moment earlier: it keeps it.
        .catch((error: unknown) => {
          if (isUniqueViolation(error)) return { count: 0 };
          throw error;
        });
      if (count === 0) return false;
      await tx.auditEvent.create({
        data: auditData({
          kind: "MICROSOFT_LINKED",
          actorId: user.id,
          targetUserId: user.id,
          client,
        }),
      });
      return true;
    });
    if (linked) {
      this.live.me(user.id);
      // The list of users of the admins shows who signs in with Microsoft.
      this.live.settings();
    }
  }

  /** Whether and to which Microsoft account the own account is connected. */
  async link(userId: string): Promise<MicrosoftLink> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { microsoftOid: true, microsoftName: true, microsoftLinkedAt: true },
    });
    return user.microsoftOid === null
      ? { name: null, linkedAt: null }
      : { name: user.microsoftName, linkedAt: user.microsoftLinkedAt?.toISOString() ?? null };
  }

  /**
   * Removes the connection: by the user, or by an admin for anybody. The next sign-in with
   * Microsoft connects again by the address. Sessions stay.
   */
  async unlink(actorId: string, userId: string, client: ClientInfo): Promise<MicrosoftLink> {
    const removed = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({
        where: { id: userId, microsoftOid: { not: null } },
        data: { microsoftOid: null, microsoftName: null, microsoftLinkedAt: null },
      });
      if (count > 0) {
        await recordAudit(tx, {
          kind: "MICROSOFT_UNLINKED",
          actorId,
          targetUserId: userId,
          client,
        });
      }
      return count > 0;
    });
    if (removed) {
      this.live.me(userId);
      this.live.settings();
    }
    return { name: null, linkedAt: null };
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "P2002";
}

/** The code in the body of an ApiError. */
function codeOf(error: ApiError): unknown {
  const body = error.getResponse();
  return typeof body === "object" ? (body as { code?: unknown }).code : null;
}
