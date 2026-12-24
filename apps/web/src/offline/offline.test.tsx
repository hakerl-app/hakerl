import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_INBOX, TEST_USER } from "@/test/api-mock";
import { memoryStore } from "@/test/memory-store";
import { renderApp } from "@/test/render";

import { leaveOffline, offlineState } from "./offline";

// H2 in the interface: the switch, the line below the header, the outbox and signing out.

let store = memoryStore();
vi.mock("./store", () => ({ browserStore: () => store }));

const files = new Map<string, Response>();
let online = true;
let refuse: string | null = null;

/** A browser that can work offline, with a server that can be unplugged. */
function device() {
  const tasks: object[] = [];
  const { calls } = mockApi({
    handler: ({ method, path, body }: MockCall) => {
      if (path === `/projects/${TEST_INBOX.id}/board`) {
        return {
          body: {
            columns: [
              {
                id: "0a4e7f4e-3333-4333-8333-000000000001",
                name: "Offen",
                position: 0,
                done: false,
              },
            ],
            tasks,
          },
        };
      }
      if (method === "POST" && path.endsWith("/tasks")) {
        return refuse
          ? { status: 404, body: { statusCode: 404, code: refuse, message: "" } }
          : { status: 201, body: { id: "server", projectId: TEST_INBOX.id, ...(body as object) } };
      }
      return undefined;
    },
  });
  const plugged = fetch;
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
    if (!online) return Promise.reject(new TypeError("Failed to fetch"));
    if (input === "/app-files.json") {
      return Promise.resolve(new Response(JSON.stringify(["/assets/app-1.js", "/favicon.svg"])));
    }
    if (input === "/") {
      return Promise.resolve(new Response('<script src="/assets/app-1.js"></script>'));
    }
    if (!input.startsWith("/api")) return Promise.resolve(new Response("file"));
    return plugged(input, init);
  });
  return calls;
}

beforeEach(() => {
  store = memoryStore();
  files.clear();
  online = true;
  refuse = null;
  const cache = {
    match: (path: string) => Promise.resolve(files.get(path)),
    put: (path: string, answer: Response) => {
      files.set(path, answer);
      return Promise.resolve();
    },
    keys: () => Promise.resolve([...files.keys()].map((path) => ({ url: `http://x${path}` }))),
    delete: () => Promise.resolve(true),
  };
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("indexedDB", {});
  vi.stubGlobal("caches", {
    open: () => Promise.resolve(cache),
    delete: () => {
      files.clear();
      return Promise.resolve(true);
    },
  });
  for (const [name, value] of Object.entries({
    serviceWorker: {
      ready: Promise.resolve({}),
      getRegistration: () => Promise.resolve(undefined),
    },
    locks: { request: (_: string, work: () => Promise<void>) => work() },
    storage: { persist: () => Promise.resolve(true) },
  })) {
    Object.defineProperty(navigator, name, { configurable: true, value });
  }
});
afterEach(async () => {
  await leaveOffline();
  for (const name of ["serviceWorker", "locks", "storage"]) Reflect.deleteProperty(navigator, name);
});

/** Switches it on in the settings and goes to "Meine Aufgaben". */
async function switchedOn(user: ReturnType<typeof userEvent.setup>) {
  const calls = device();
  const app = renderApp("/settings/work");
  const toggle = await screen.findByRole("switch", { name: "Offline-Nutzung" });
  expect(toggle).toHaveAttribute("aria-checked", "false");
  await user.click(toggle);
  await waitFor(() => {
    expect(offlineState.layer()).not.toBeNull();
  });
  expect(toggle).toHaveAttribute("aria-checked", "true");
  await act(() => app.router.navigate("/inbox"));
  await screen.findByRole("textbox", { name: "Neue Aufgabe" });
  await waitFor(() => {
    expect(store.all.has(`/projects/${TEST_INBOX.id}/board`)).toBe(true);
    expect(store.all.has("/auth/me")).toBe(true);
  });
  return { calls, ...app };
}

const bar = () => document.querySelector("[data-offline-bar]");

describe("working without a connection (H2)", () => {
  it("keeps the app and says why it cannot be switched on where the browser forbids it", async () => {
    vi.stubGlobal("isSecureContext", false);
    renderApp("/settings/work");
    const toggle = await screen.findByRole("switch", { name: "Offline-Nutzung" });
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAccessibleDescription(/nur, wenn Hakerl über https geöffnet ist/);
  });

  it("puts the page last into the cache, and only files of the same version", async () => {
    await switchedOn(userEvent.setup());
    expect([...files.keys()].at(-1)).toBe("/index.html");
    expect(files.has("/assets/app-1.js")).toBe(true);
  });

  it("shows a new task at once, marks it, and sends it when the connection is back", async () => {
    const user = userEvent.setup();
    const { calls } = await switchedOn(user);
    expect(bar()).toBeEmptyDOMElement();
    online = false;
    await user.type(screen.getByRole("textbox", { name: "Neue Aufgabe" }), "Kabel holen{Enter}");
    expect(await screen.findByText("Noch nicht gesendet")).toBeInTheDocument();
    expect(bar()).toHaveTextContent(
      /Ohne Verbindung\. Stand von \d\d:\d\d\..*1 Eintrag noch nicht/,
    );

    online = true;
    await act(async () => {
      await offlineState.layer()?.probe();
      await offlineState.layer()?.flush();
    });
    expect(bar()).toBeEmptyDOMElement();
    expect(calls.filter((call) => call.method === "POST" && call.path.endsWith("/tasks"))).toEqual([
      expect.objectContaining({
        body: expect.objectContaining({ title: "Kabel holen" }) as object,
      }),
    ]);
  });

  it("keeps what was refused with its reason until the user decides", async () => {
    const user = userEvent.setup();
    await switchedOn(user);
    online = false;
    await user.type(screen.getByRole("textbox", { name: "Neue Aufgabe" }), "Kabel holen{Enter}");
    await screen.findByText("Noch nicht gesendet");
    online = true;
    refuse = "NOT_FOUND";
    await act(async () => {
      await offlineState.layer()?.probe();
      await offlineState.layer()?.flush();
    });
    expect(bar()).toHaveTextContent("1 Eintrag konnte nicht gesendet werden");
    await user.click(screen.getByRole("button", { name: "Ansehen" }));
    const outbox = await screen.findByRole("dialog", { name: "Ausgang" });
    expect(outbox).toHaveTextContent(/Kabel holen.*Nicht gesendet:/);
    expect(
      within(outbox).getByRole("button", { name: "Kabel holen in „Meine Aufgaben“ legen" }),
    ).toBeInTheDocument();
    expect(
      within(outbox).getByRole("button", { name: "Kabel holen noch einmal senden" }),
    ).toBeInTheDocument();
    await user.click(within(outbox).getByRole("button", { name: "Kabel holen verwerfen" }));
    const question = await screen.findByRole("alertdialog", { name: "Eintrag verwerfen?" });
    expect(offlineState.snapshot().entries).toHaveLength(1);
    await user.click(within(question).getByRole("button", { name: "Verwerfen" }));
    await waitFor(() => {
      expect(offlineState.snapshot().entries).toEqual([]);
    });
    expect(await screen.findByText("Alles ist gesendet.")).toBeInTheDocument();
  });

  it("asks before a sign-out that would lose something, and then leaves nothing behind", async () => {
    const user = userEvent.setup();
    const { calls } = await switchedOn(user);
    online = false;
    await user.type(screen.getByRole("textbox", { name: "Neue Aufgabe" }), "Kabel holen{Enter}");
    await screen.findByText("Noch nicht gesendet");
    const leave = async () => {
      await user.click(screen.getByRole("button", { name: new RegExp(TEST_USER.name) }));
      await user.click(await screen.findByRole("menuitem", { name: "Abmelden" }));
      return screen.findByRole("alertdialog", { name: "Abmelden und verwerfen?" });
    };
    const first = await leave();
    expect(first).toHaveTextContent("1 Eintrag ist noch nicht gesendet.");
    await user.click(within(first).getByRole("button", { name: "Abbrechen" }));
    expect(offlineState.snapshot().entries).toHaveLength(1);

    refuse = "NOT_FOUND";
    online = true;
    const second = await leave();
    await user.click(within(second).getByRole("button", { name: "Abmelden und verwerfen" }));
    expect(await screen.findByRole("button", { name: "Anmelden" })).toBeInTheDocument();
    expect(store.all.size).toBe(0);
    expect(await store.entries()).toEqual([]);
    expect(offlineState.layer()).toBeNull();
    expect(calls.some((call) => call.path === "/auth/logout")).toBe(true);
  });
});
