import { AsyncLocalStorage } from "node:async_hooks";

import { TAB_HEADER, TAB_ID_PATTERN } from "@hakerl/shared";
import type { NextFunction, Request, Response } from "express";

/** Where the request in progress comes from (D6): the browser tab, and the signed-in user. */
interface Origin {
  readonly tab: string | null;
  /** Set by the AuthGuard once it knows who signed in. */
  userId: string | null;
}

const origin = new AsyncLocalStorage<Origin>();

/** The tab of the request in progress, for the `origin` of a live event. */
export function currentTab(): string | null {
  return origin.getStore()?.tab ?? null;
}

/** The user who makes the request in progress, if signed in. */
export function currentActor(): string | null {
  return origin.getStore()?.userId ?? null;
}

/** Notes who signed in for the request in progress (called by the AuthGuard). */
export function noteActor(userId: string): void {
  const store = origin.getStore();
  if (store) store.userId = userId;
}

/**
 * Express middleware: keeps the tab id of the request (header x-hakerl-tab) for everything
 * the request does, so that it need not be handed through every call. A malformed id counts
 * as none.
 */
export function rememberTab(request: Request, _response: Response, next: NextFunction): void {
  const value = request.get(TAB_HEADER);
  origin.run(
    { tab: value !== undefined && TAB_ID_PATTERN.test(value) ? value : null, userId: null },
    next,
  );
}
