import type { IncomingMessage } from "node:http";
import type { TLSSocket } from "node:tls";

import { LIVE_CLOSE, LIVE_PATH, type LiveEvent } from "@hakerl/shared";
import { Inject, type OnModuleDestroy } from "@nestjs/common";
import {
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  WebSocketGateway,
} from "@nestjs/websockets";
import type { WebSocket } from "ws";

import { AuthService } from "../auth/auth.service.js";
import { expectedOrigin } from "../auth/origin.js";
import { readSessionToken, SESSION_IDLE_MS } from "../auth/session-cookie.js";
import { TwoFactorService } from "../auth/two-factor.service.js";
import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { PrismaService } from "../database/prisma.service.js";
import { LiveHub, type LiveOwner } from "./live-hub.js";

/** How often the server pings: a connection that does not answer in time is ended. */
const PING_MS = 30_000;
/** How often every open connection is checked against its session once more. */
const RECHECK_MS = 5 * 60_000;

/**
 * The live connection (D6) at /api/live: from the server to the browser only. A connection is
 * taken on only from Hakerl's own origin and with a session that may be used, by the rules of
 * the AuthGuard; the browser cannot set the CSRF header on a WebSocket, so the origin check
 * stands in for it. What the browser sends is not processed (at most 1 KiB).
 */
@WebSocketGateway({ path: LIVE_PATH, maxPayload: 1024 })
export class LiveGateway
  implements
    OnGatewayInit,
    OnGatewayConnection<WebSocket>,
    OnGatewayDisconnect<WebSocket>,
    OnModuleDestroy
{
  private readonly alive = new WeakMap<WebSocket, boolean>();
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly auth: AuthService,
    private readonly twoFactor: TwoFactorService,
    private readonly hub: LiveHub,
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  afterInit(): void {
    const ping = setInterval(() => {
      this.ping();
    }, PING_MS);
    const recheck = setInterval(() => {
      void this.recheck();
    }, RECHECK_MS);
    // The timers keep no process alive on their own (tests, shutdown).
    ping.unref();
    recheck.unref();
    this.timers = [ping, recheck];
  }

  onModuleDestroy(): void {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
  }

  async handleConnection(socket: WebSocket, request: IncomingMessage): Promise<void> {
    const encrypted = (request.socket as Partial<TLSSocket>).encrypted === true;
    const own = expectedOrigin(request.headers, encrypted, this.env.TRUST_PROXY_HOPS);
    if (!request.headers.origin || request.headers.origin !== own) {
      socket.close(LIVE_CLOSE.FORBIDDEN);
      return;
    }
    const token = readSessionToken(request);
    const auth = token ? await this.auth.authenticate(token) : null;
    if (!auth) {
      socket.close(LIVE_CLOSE.UNAUTHENTICATED);
      return;
    }
    if (auth.user.mustChangePassword || (await this.twoFactor.setupRequired(auth.user))) {
      socket.close(LIVE_CLOSE.FORBIDDEN);
      return;
    }
    // Gone while the session was looked up.
    if (socket.readyState !== socket.OPEN) return;
    if (!this.hub.add(socket, { userId: auth.user.id, sessionId: auth.session.id })) {
      socket.close(LIVE_CLOSE.TOO_MANY);
      return;
    }
    this.alive.set(socket, true);
    socket.on("pong", () => {
      this.alive.set(socket, true);
    });
    const hello: LiveEvent = { type: "hello" };
    socket.send(JSON.stringify(hello));
  }

  handleDisconnect(socket: WebSocket): void {
    this.hub.remove(socket);
  }

  /** Ends connections that did not answer the last ping, and pings the others. */
  ping(): void {
    for (const { socket } of this.hub.connections()) {
      if (this.alive.get(socket) === false) {
        this.hub.remove(socket);
        socket.terminate();
        continue;
      }
      this.alive.set(socket, false);
      socket.ping();
    }
  }

  /**
   * Checks every open connection against its session once more: a session that ended by a
   * way that does not close its connections itself (expired, deleted elsewhere) ends them here.
   */
  async recheck(now = Date.now()): Promise<void> {
    const bySession = new Map<string, LiveOwner>();
    for (const { owner } of this.hub.connections()) bySession.set(owner.sessionId, owner);
    for (const owner of bySession.values()) {
      const code = await this.closeCode(owner, now);
      if (code !== null) this.hub.closeSession(owner.sessionId, code);
    }
  }

  /** Why the connections of this session must end, or null while they may stay. */
  private async closeCode(owner: LiveOwner, now: number): Promise<number | null> {
    const session = await this.prisma.session.findUnique({
      where: { id: owner.sessionId },
      include: { user: true },
    });
    if (!session) return LIVE_CLOSE.UNAUTHENTICATED;
    if (
      session.userId !== owner.userId ||
      session.user.disabledAt !== null ||
      now - session.lastUsedAt.getTime() > SESSION_IDLE_MS
    ) {
      return LIVE_CLOSE.UNAUTHENTICATED;
    }
    if (session.user.mustChangePassword || (await this.twoFactor.setupRequired(session.user))) {
      return LIVE_CLOSE.FORBIDDEN;
    }
    return null;
  }
}
