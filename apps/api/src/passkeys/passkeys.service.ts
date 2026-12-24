import { isIP } from "node:net";

import {
  type CreatePasskeyRequest,
  PASSKEY_CHALLENGE_MINUTES,
  PASSKEY_LIMIT,
  type PasskeyInfo,
  type PasskeyLoginRequest,
  type PasskeysInfo,
} from "@hakerl/shared";
import { Injectable } from "@nestjs/common";
import {
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";

import { auditData } from "../audit/audit-entry.js";
import { AuthService } from "../auth/auth.service.js";
import { verifyPassword } from "../auth/password.js";
import { hashSessionToken, newSessionToken } from "../auth/session-cookie.js";
import { ApiError } from "../common/api-error.js";
import type { ClientInfo } from "../common/client-info.js";
import { PrismaService } from "../database/prisma.service.js";
import type { Passkey, User } from "../generated/prisma/client.js";
import { LiveEventsService } from "../live/live-events.service.js";
import { SystemSettingsService } from "../system/system-settings.service.js";

const TIMEOUT_MS = PASSKEY_CHALLENGE_MINUTES * 60_000;
/** EdDSA, ES256 and RS256: what the devices of today can do. */
const ALGORITHMS = [-8, -7, -257];
const TRANSPORTS = ["ble", "hybrid", "internal", "nfc", "usb"] as const;

const infoOf = (row: Passkey): PasskeyInfo => ({
  id: row.id,
  name: row.name,
  createdAt: row.createdAt.toISOString(),
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
});

const transportsOf = (values: readonly string[]): AuthenticatorTransport[] =>
  TRANSPORTS.filter((entry) => values.includes(entry));

/** What a passkey is bound to: the name of the host, and the page that asks for it. */
interface RelyingParty {
  readonly id: string;
  readonly origin: string;
}

/**
 * Signing in with a passkey (I13, spec 4.8). The device keeps a private key for the
 * address of the app, and the server only the public one.
 *
 * - The device has to check the person itself (finger, face or PIN). So a passkey counts as
 *   two factors: no code is asked for after it.
 * - Every request to a device works once, for five minutes, and in the browser it was made for.
 * - Adding and deleting ask for the password: a browser left open must not be enough.
 */
@Injectable()
export class PasskeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly system: SystemSettingsService,
    private readonly auth: AuthService,
    private readonly live: LiveEventsService,
  ) {}

  /**
   * Null while passkeys cannot work: browsers make them only for a name (no IP address) and
   * over https. "localhost" counts as safe, for trying Hakerl out.
   */
  private async party(): Promise<RelyingParty | null> {
    const address = await this.system.publicUrl();
    if (address === null || !URL.canParse(address)) return null;
    const { protocol, hostname, origin } = new URL(address);
    if (hostname === "localhost") return { id: hostname, origin };
    if (protocol !== "https:" || isIP(hostname.replace(/^\[|\]$/g, "")) !== 0) return null;
    return { id: hostname, origin };
  }

  private async requireParty(): Promise<RelyingParty> {
    const party = await this.party();
    if (!party) {
      throw new ApiError(409, "PASSKEY_NEEDS_HTTPS", "Passkeys need a public address with https");
    }
    return party;
  }

  /** The page passkeys work on, or null; the login page offers them only there. */
  async origin(): Promise<string | null> {
    return (await this.party())?.origin ?? null;
  }

  async list(userId: string): Promise<PasskeysInfo> {
    const [passkeys, origin] = await Promise.all([
      this.prisma.passkey.findMany({
        where: { userId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
      this.origin(),
    ]);
    return { passkeys: passkeys.map(infoOf), origin };
  }

  /** What the browser needs to make a new passkey, and the token of its cookie. */
  async beginAdding(
    user: User,
    password: string,
    now = new Date(),
  ): Promise<{ options: PublicKeyCredentialCreationOptionsJSON; token: string }> {
    const party = await this.requireParty();
    await this.checkPassword(user, password);
    const known = await this.prisma.passkey.findMany({ where: { userId: user.id } });
    if (known.length >= PASSKEY_LIMIT) throw tooMany();
    const options = await generateRegistrationOptions({
      rpName: "Hakerl",
      rpID: party.id,
      userName: user.email,
      userDisplayName: user.name,
      userID: new Uint8Array(Buffer.from(user.id.replaceAll("-", ""), "hex")),
      attestationType: "none",
      timeout: TIMEOUT_MS,
      // The same device twice would only be confusing.
      excludeCredentials: known.map((row) => ({
        id: row.credentialId,
        transports: transportsOf(row.transports),
      })),
      // The device knows the account itself: the login page asks for no address.
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      supportedAlgorithmIDs: ALGORITHMS,
    });
    return { options, token: await this.keepChallenge(options.challenge, user.id, now) };
  }

  async add(
    user: User,
    token: string | undefined,
    body: CreatePasskeyRequest,
    client: ClientInfo,
    now = new Date(),
  ): Promise<PasskeyInfo> {
    const party = await this.requireParty();
    const challenge = await this.takeChallenge(token, user.id, now);
    const verified = await verifyRegistrationResponse({
      response: body.credential as RegistrationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: party.origin,
      expectedRPID: party.id,
      requireUserVerification: true,
      supportedAlgorithmIDs: ALGORITHMS,
    }).catch(() => null);
    if (!verified?.verified) throw refused(400);
    const { credential } = verified.registrationInfo;
    const row = await this.prisma.$transaction(async (tx) => {
      // One after the other per person: two at once must not pass the limit together.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
      if ((await tx.passkey.count({ where: { userId: user.id } })) >= PASSKEY_LIMIT) {
        throw tooMany();
      }
      if (await tx.passkey.findUnique({ where: { credentialId: credential.id } })) {
        throw refused(400);
      }
      const created = await tx.passkey.create({
        data: {
          userId: user.id,
          credentialId: credential.id,
          publicKey: credential.publicKey,
          counter: credential.counter,
          transports: transportsOf(credential.transports ?? []),
          name: body.name,
        },
      });
      await tx.auditEvent.create({
        data: auditData({
          kind: "PASSKEY_ADDED",
          actorId: user.id,
          targetUserId: user.id,
          client,
        }),
      });
      return created;
    });
    this.live.me(user.id);
    return infoOf(row);
  }

  async remove(user: User, id: string, password: string, client: ClientInfo): Promise<void> {
    await this.checkPassword(user, password);
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.passkey.deleteMany({ where: { id, userId: user.id } });
      if (count === 0) throw new ApiError(404, "NOT_FOUND", "Passkey not found");
      await tx.auditEvent.create({
        data: auditData({
          kind: "PASSKEY_DELETED",
          actorId: user.id,
          targetUserId: user.id,
          client,
        }),
      });
    });
    this.live.me(user.id);
  }

  /**
   * What the browser needs to sign in. It names no account and no passkey: the device offers
   * what it has, so nobody learns here who has an account.
   */
  async beginLogin(
    now = new Date(),
  ): Promise<{ options: PublicKeyCredentialRequestOptionsJSON; token: string }> {
    const party = await this.requireParty();
    const options = await generateAuthenticationOptions({
      rpID: party.id,
      userVerification: "required",
      timeout: TIMEOUT_MS,
    });
    return { options, token: await this.keepChallenge(options.challenge, null, now) };
  }

  /** Opens a session for whom the passkey belongs to. */
  async login(
    token: string | undefined,
    body: PasskeyLoginRequest,
    client: ClientInfo,
    now = new Date(),
  ): Promise<{ token: string; user: User }> {
    const party = await this.requireParty();
    const challenge = await this.takeChallenge(token, null, now);
    const row = await this.prisma.passkey.findUnique({
      where: { credentialId: body.credential.id },
      include: { user: true },
    });
    if (!row) {
      await this.auth.failed(null, "PASSKEY_UNKNOWN", client, "PASSKEY");
      throw refused(401);
    }
    const verified = await verifyAuthenticationResponse({
      response: body.credential as AuthenticationResponseJSON,
      expectedChallenge: challenge,
      expectedOrigin: party.origin,
      expectedRPID: party.id,
      requireUserVerification: true,
      credential: {
        id: row.credentialId,
        publicKey: new Uint8Array(row.publicKey),
        counter: Number(row.counter),
        transports: transportsOf(row.transports),
      },
    }).catch(() => null);
    // The counter moves with the check that it still is where it was: a copy of a device
    // that signs at the same moment opens nothing.
    const fresh =
      verified?.verified === true &&
      (
        await this.prisma.passkey.updateMany({
          where: { id: row.id, counter: row.counter },
          data: { counter: verified.authenticationInfo.newCounter, lastUsedAt: now },
        })
      ).count === 1;
    if (!fresh) {
      await this.auth.failed(row.userId, "PASSKEY", client, "PASSKEY");
      throw refused(401);
    }
    return this.auth.signInWithPasskey(row.user, client);
  }

  private async checkPassword(user: User, password: string): Promise<void> {
    if (!(await verifyPassword(user.passwordHash, password))) {
      throw new ApiError(400, "WRONG_PASSWORD", "The current password is wrong");
    }
  }

  private async keepChallenge(challenge: string, userId: string | null, now: Date) {
    const token = newSessionToken();
    await this.prisma.$transaction([
      this.prisma.passkeyChallenge.deleteMany({ where: { expiresAt: { lt: now } } }),
      this.prisma.passkeyChallenge.create({
        data: {
          tokenHash: hashSessionToken(token),
          userId,
          challenge,
          expiresAt: new Date(now.getTime() + TIMEOUT_MS),
        },
      }),
    ]);
    return token;
  }

  /** The challenge behind the cookie. It is gone afterwards, whatever comes of it. */
  private async takeChallenge(
    token: string | undefined,
    userId: string | null,
    now: Date,
  ): Promise<string> {
    const expired = new ApiError(
      userId === null ? 401 : 409,
      "PASSKEY_EXPIRED",
      "This request to the device is over; start again",
    );
    if (token === undefined) throw expired;
    const [row] = await this.prisma.$queryRaw<{ challenge: string; expires_at: Date }[]>`
      DELETE FROM passkey_challenges
      WHERE token_hash = ${hashSessionToken(token)}
        AND user_id IS NOT DISTINCT FROM ${userId}::uuid
      RETURNING challenge, expires_at`;
    if (!row || row.expires_at <= now) throw expired;
    return row.challenge;
  }
}

const refused = (status: number) =>
  new ApiError(status, "PASSKEY_REFUSED", "The passkey was not accepted");
const tooMany = () =>
  new ApiError(409, "TOO_MANY_PASSKEYS", `At most ${String(PASSKEY_LIMIT)} passkeys per person`);
