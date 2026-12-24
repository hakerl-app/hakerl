import { LIVE_CLOSE, LIVE_PATH, type LiveEvent, liveEventSchema } from "@hakerl/shared";

/** How long to wait before the next try, one step further after every failed one. */
const WAITS_MS = [1000, 2000, 5000, 10_000, 30_000];

export interface LiveClientOptions {
  /** A checked event from the server. */
  onEvent: (event: LiveEvent) => void;
  /** The connection is (again) open; `again` is true when it was open before. */
  onOpen: (again: boolean) => void;
  /** The session is gone (4401): the app finds out through its normal sign-in check. */
  onSignedOut: () => void;
  /** For tests: how to open a socket, and how to wait. */
  open?: (url: string) => WebSocket;
  wait?: (run: () => void, ms: number) => () => void;
  random?: () => number;
}

/**
 * The live connection of the browser (D6) at /api/live on its own origin. It opens again by
 * itself after a break, waiting a little longer each time (1, 2, 5, 10, 30 s, with some
 * chance in it so that not all tabs come at once), and at once when the network is back or
 * the page is shown again. After 4401 (no session) and 4403 (not allowed) it does not try
 * again. Events that do not have the agreed form are dropped.
 */
export class LiveClient {
  private socket: WebSocket | null = null;
  private failures = 0;
  private wasOpen = false;
  private stopped = false;
  private given = false;
  private cancelWait: (() => void) | null = null;
  private readonly open: (url: string) => WebSocket;
  private readonly wait: (run: () => void, ms: number) => () => void;
  private readonly random: () => number;

  private readonly options: LiveClientOptions;

  constructor(options: LiveClientOptions) {
    this.options = options;
    this.open = options.open ?? ((url) => new WebSocket(url));
    this.wait =
      options.wait ??
      ((run, ms) => {
        const timer = window.setTimeout(run, ms);
        return () => {
          window.clearTimeout(timer);
        };
      });
    this.random = options.random ?? Math.random;
  }

  /** Opens the connection, and keeps it open until stop(). */
  start(): void {
    window.addEventListener("online", this.now);
    document.addEventListener("visibilitychange", this.onVisible);
    this.connect();
  }

  /** Closes the connection for good (the user left the app or signed out). */
  stop(): void {
    this.stopped = true;
    window.removeEventListener("online", this.now);
    document.removeEventListener("visibilitychange", this.onVisible);
    this.cancelWait?.();
    this.cancelWait = null;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  /** Tries at once, without waiting: the network is back. */
  private readonly now = (): void => {
    if (this.stopped || this.given || this.socket) return;
    this.cancelWait?.();
    this.cancelWait = null;
    this.connect();
  };

  private readonly onVisible = (): void => {
    if (document.visibilityState === "visible") this.now();
  };

  private connect(): void {
    const url = new URL(LIVE_PATH, window.location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = this.open(url.href);
    this.socket = socket;
    socket.onmessage = (message: MessageEvent) => {
      if (this.socket !== socket) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(message.data));
      } catch {
        return;
      }
      const event = liveEventSchema.safeParse(parsed);
      if (!event.success) return;
      if (event.data.type === "hello") {
        this.failures = 0;
        this.options.onOpen(this.wasOpen);
        this.wasOpen = true;
        return;
      }
      this.options.onEvent(event.data);
    };
    socket.onclose = (closed: CloseEvent) => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.stopped) return;
      if (closed.code === LIVE_CLOSE.UNAUTHENTICATED || closed.code === LIVE_CLOSE.FORBIDDEN) {
        this.given = true;
        if (closed.code === LIVE_CLOSE.UNAUTHENTICATED) this.options.onSignedOut();
        return;
      }
      this.later(closed.code === LIVE_CLOSE.TOO_MANY);
    };
  }

  /** Waits before the next try; after too many connections the longest wait. */
  private later(long: boolean): void {
    const step = long ? WAITS_MS.length - 1 : Math.min(this.failures, WAITS_MS.length - 1);
    this.failures += 1;
    const base = WAITS_MS[step] ?? 30_000;
    // Between 80 % and 120 % of the step.
    const ms = Math.round(base * (0.8 + 0.4 * this.random()));
    this.cancelWait = this.wait(() => {
      this.cancelWait = null;
      if (!this.stopped) this.connect();
    }, ms);
  }
}
