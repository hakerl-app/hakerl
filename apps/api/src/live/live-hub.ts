import { LIVE_CLOSE, LIVE_MAX_CONNECTIONS, type LiveEvent } from "@hakerl/shared";
import { Injectable } from "@nestjs/common";
import type { WebSocket } from "ws";

/** Whom an open live connection belongs to. */
export interface LiveOwner {
  readonly userId: string;
  readonly sessionId: string;
}

/**
 * The open live connections of this api process (D6), by user and by session. Sending and
 * closing go through here; the gateway adds and removes. It lives in a module without imports,
 * so that the services that end sessions can reach it.
 */
@Injectable()
export class LiveHub {
  private readonly byUser = new Map<string, Set<WebSocket>>();
  private readonly bySession = new Map<string, Set<WebSocket>>();
  private readonly owners = new WeakMap<WebSocket, LiveOwner>();

  /**
   * Takes a signed-in connection on.
   *
   * @returns false when the user has the most connections already: the caller closes it
   */
  add(socket: WebSocket, owner: LiveOwner): boolean {
    const mine = this.byUser.get(owner.userId) ?? new Set();
    if (mine.size >= LIVE_MAX_CONNECTIONS) return false;
    mine.add(socket);
    this.byUser.set(owner.userId, mine);
    const session = this.bySession.get(owner.sessionId) ?? new Set();
    session.add(socket);
    this.bySession.set(owner.sessionId, session);
    this.owners.set(socket, owner);
    return true;
  }

  /** Forgets a connection that closed. */
  remove(socket: WebSocket): void {
    const owner = this.owners.get(socket);
    if (!owner) return;
    this.owners.delete(socket);
    const drop = (map: Map<string, Set<WebSocket>>, key: string) => {
      const set = map.get(key);
      set?.delete(socket);
      if (set?.size === 0) map.delete(key);
    };
    drop(this.byUser, owner.userId);
    drop(this.bySession, owner.sessionId);
  }

  /** Every open connection with its owner. */
  connections(): { socket: WebSocket; owner: LiveOwner }[] {
    return [...this.byUser.values()].flatMap((sockets) =>
      [...sockets].flatMap((socket) => {
        const owner = this.owners.get(socket);
        return owner ? [{ socket, owner }] : [];
      }),
    );
  }

  /** Sends an event to every open connection of these users. */
  send(userIds: Iterable<string>, event: LiveEvent): void {
    const text = JSON.stringify(event);
    for (const userId of new Set(userIds)) {
      for (const socket of this.byUser.get(userId) ?? []) {
        if (socket.readyState === socket.OPEN) socket.send(text);
      }
    }
  }

  /** Closes the connections of a session that ended (sign-out, ended by the user). */
  closeSession(sessionId: string, code: number = LIVE_CLOSE.UNAUTHENTICATED): void {
    for (const socket of [...(this.bySession.get(sessionId) ?? [])]) this.close(socket, code);
  }

  /**
   * Closes the connections of a user whose sessions ended (password changed or reset,
   * account blocked), but those of the session that is kept.
   */
  closeUser(userId: string, keepSessionId?: string): void {
    for (const socket of [...(this.byUser.get(userId) ?? [])]) {
      if (this.owners.get(socket)?.sessionId !== keepSessionId) {
        this.close(socket, LIVE_CLOSE.UNAUTHENTICATED);
      }
    }
  }

  /** Closes one connection with a code the browser understands, and forgets it. */
  close(socket: WebSocket, code: number): void {
    this.remove(socket);
    if (socket.readyState === socket.OPEN || socket.readyState === socket.CONNECTING) {
      socket.close(code);
    }
  }
}
