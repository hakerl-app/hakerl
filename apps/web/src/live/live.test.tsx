import { LIVE_CLOSE } from "@hakerl/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import { TAB_ID } from "@/api/client";
import { dragEnded, dragStarted } from "@/board/drag-registry";
import { FakeWebSocket } from "@/test/fake-websocket";

import { LiveClient } from "./live-client";
import { keysFor } from "./live-keys";
import { LIVE_BATCH_MS, useLiveUpdates } from "./use-live-updates";

// D6 in the browser: which data an event loads again, the connection that opens again by
// itself, and the wait while a card is in the hand. The server side is tested in
// apps/api/test/live.http.spec.ts and live-events.http.spec.ts.

const P = "018f0000-0000-7000-8000-000000000005";
const T = "018f0000-0000-7000-8000-000000000007";

describe("keysFor", () => {
  it("loads the board, archive, trash, views and the tasks of a project event", () => {
    expect(keysFor({ type: "project", projectId: P, taskIds: [T], origin: null })).toEqual([
      ["board", P],
      ["project", P, "fields"],
      ["project", P, "buttons"],
      ["project", P, "rules"],
      ["project", P, "form"],
      ["project", P, "notes"],
      ["archive", P],
      ["trash", P],
      ["views"],
      ["ai", "project", P],
      ["ai", "status"],
      ["task", T],
    ]);
  });

  it("loads the labels and everything that shows them on a labels event", () => {
    expect(keysFor({ type: "labels", origin: null })).toEqual([
      ["labels"],
      ["board"],
      ["task"],
      ["views"],
    ]);
    // With the bell also what waits for the own approval (D13).
    expect(keysFor({ type: "notifications", origin: null })).toEqual([
      ["notifications"],
      ["views", "approvals"],
    ]);
    // A share that ends hides notifications: the bell is loaded again with the projects.
    expect(keysFor({ type: "projects", origin: null })).toContainEqual(["notifications"]);
    expect(keysFor({ type: "hello" })).toEqual([]);
  });
});

describe("keysFor, own things (F4, F5)", () => {
  it("loads the own tokens, calendar subscription and webhooks on a me event", () => {
    const keys = keysFor({ type: "me", origin: null });
    expect(keys).toContainEqual(["api-tokens"]);
    expect(keys).toContainEqual(["calendar-feed"]);
    expect(keys).toContainEqual(["external-calendars"]);
    expect(keys).toContainEqual(["webhooks"]);
  });

  it("loads the connection to Microsoft and the own address for mails on a me event", () => {
    const keys = keysFor({ type: "me", origin: null });
    expect(keys).toContainEqual(["auth", "microsoft"]);
    expect(keys).toContainEqual(["mail-address"]);
  });
});

describe("keysFor, settings of the admins (F2, F6)", () => {
  it("loads the pages of the admins, the login page and the own address for mails", () => {
    expect(keysFor({ type: "settings", origin: null })).toEqual([
      ["admin"],
      ["auth", "options"],
      ["mail-address"],
    ]);
  });
});

describe("LiveClient", () => {
  const setup = () => {
    const waits: { run: () => void; ms: number }[] = [];
    const events: unknown[] = [];
    const opened: boolean[] = [];
    const signedOut = vi.fn();
    const client = new LiveClient({
      onEvent: (event) => events.push(event),
      onOpen: (again) => opened.push(again),
      onSignedOut: signedOut,
      wait: (run, ms) => {
        waits.push({ run, ms });
        return () => undefined;
      },
      random: () => 0.5,
    });
    client.start();
    const socket = () => FakeWebSocket.last();
    return { client, waits, events, opened, signedOut, socket };
  };

  it("opens /api/live on its own origin and hands on checked events only", () => {
    const { events, opened, socket } = setup();
    expect(socket().url).toBe(`ws://${window.location.host}/api/live`);
    socket().open();
    expect(opened).toEqual([false]);
    socket().receive({ type: "project", projectId: P, origin: null });
    // Not of the agreed form: dropped.
    socket().receive({ type: "project", projectId: "kein-uuid", origin: null });
    socket().receive({ type: "unbekannt" });
    socket().onmessage?.({ data: "kein json" } as MessageEvent);
    expect(events).toEqual([{ type: "project", projectId: P, origin: null }]);
  });

  it("waits longer after every break, and starts over after a hello", () => {
    const { waits, opened, socket } = setup();
    for (let index = 0; index < 6; index++) {
      socket().closeBy(1006);
      waits.at(-1)?.run();
    }
    expect(waits.map((wait) => wait.ms)).toEqual([1000, 2000, 5000, 10_000, 30_000, 30_000]);
    socket().open();
    expect(opened).toEqual([false]);
    socket().closeBy(1006);
    expect(waits.at(-1)?.ms).toBe(1000);
    waits.at(-1)?.run();
    socket().open();
    // Open again after a break: the app loads everything again.
    expect(opened).toEqual([false, true]);
  });

  it("does not try again without a session or permission, and says so for the session", () => {
    const first = setup();
    first.socket().closeBy(LIVE_CLOSE.UNAUTHENTICATED);
    expect(first.waits).toEqual([]);
    expect(first.signedOut).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("online"));
    expect(FakeWebSocket.made).toHaveLength(1);
    first.client.stop();

    const second = setup();
    second.socket().closeBy(LIVE_CLOSE.FORBIDDEN);
    expect(second.waits).toEqual([]);
    expect(second.signedOut).not.toHaveBeenCalled();
  });

  it("tries again at once when the network is back", () => {
    const { socket } = setup();
    socket().closeBy(1006);
    expect(FakeWebSocket.made).toHaveLength(1);
    window.dispatchEvent(new Event("online"));
    expect(FakeWebSocket.made).toHaveLength(2);
  });
});

describe("useLiveUpdates", () => {
  let queryClient: QueryClient;
  let invalidate: MockInstance<QueryClient["invalidateQueries"]>;

  function Shell() {
    useLiveUpdates();
    return null;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    queryClient = new QueryClient();
    invalidate = vi.spyOn(queryClient, "invalidateQueries");
    render(
      <QueryClientProvider client={queryClient}>
        <Shell />
      </QueryClientProvider>,
    );
    act(() => {
      FakeWebSocket.made.at(-1)?.open();
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const socket = () => FakeWebSocket.last();
  const keys = () => invalidate.mock.calls.map((call) => call[0]?.queryKey);

  it("loads the data of an event once, after a short wait that gathers several", () => {
    act(() => {
      socket().receive({ type: "project", projectId: P, taskIds: [T], origin: "anderer-tab" });
      socket().receive({ type: "project", projectId: P, taskIds: [T], origin: "anderer-tab" });
    });
    expect(invalidate).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(LIVE_BATCH_MS);
    });
    expect(keys()).toEqual([
      ["board", P],
      ["project", P, "fields"],
      ["project", P, "buttons"],
      ["project", P, "rules"],
      ["project", P, "form"],
      ["project", P, "notes"],
      ["archive", P],
      ["trash", P],
      ["views"],
      ["ai", "project", P],
      ["ai", "status"],
      ["task", T],
    ]);
  });

  it("skips what this tab did itself", () => {
    act(() => {
      socket().receive({ type: "project", projectId: P, origin: TAB_ID });
      vi.advanceTimersByTime(LIVE_BATCH_MS);
    });
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("waits with a board while a card of it is in the hand, then loads it once", () => {
    dragStarted(P);
    act(() => {
      socket().receive({ type: "project", projectId: P, origin: null });
      vi.advanceTimersByTime(LIVE_BATCH_MS * 5);
    });
    expect(keys()).not.toContainEqual(["board", P]);
    // What is not the board goes at once.
    expect(keys()).toContainEqual(["archive", P]);
    act(() => {
      dragEnded(P);
      vi.advanceTimersByTime(LIVE_BATCH_MS);
    });
    expect(
      keys().filter((key) => JSON.stringify(key) === JSON.stringify(["board", P])),
    ).toHaveLength(1);
  });

  it("loads everything again after a break of the connection", () => {
    act(() => {
      socket().closeBy(1006);
      vi.advanceTimersByTime(1500);
    });
    act(() => {
      socket().open();
    });
    expect(invalidate).toHaveBeenCalledWith();
  });
});
