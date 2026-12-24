import type { CurrentUser, ProjectInfo } from "@hakerl/shared";
import { vi } from "vitest";

export const TEST_USER: CurrentUser = {
  id: "018f0000-0000-7000-8000-000000000001",
  email: "anna@example.com",
  name: "Anna Kern",
  initials: "AK",
  role: "MEMBER",
  mustChangePassword: false,
  timezone: "Europe/Vienna",
  language: "de",
  theme: { template: "stahlblau", mode: "system", background: "waves", blur: "soft" },
  effectsEnabled: true,
  soundsEnabled: true,
  afterHoursGuard: false,
  singleKeyShortcuts: true,
  aiTone: "FACTUAL",
};

/** The inbox of TEST_USER (B3). */
export const TEST_INBOX: ProjectInfo = {
  id: "018f0000-0000-7000-8000-0000000000e1",
  name: "Meine Aufgaben",
  kind: "INBOX",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: { id: TEST_USER.id, name: TEST_USER.name, initials: TEST_USER.initials },
  customer: null,
  role: "OWNER",
  archivedAt: null,
};

export interface MockCall {
  method: string;
  path: string;
  body: unknown;
}

/**
 * The answer of a test to a call: a JSON `body`, or `text` sent as it is (the lines of a
 * streamed AI answer).
 */
type Handler = (call: MockCall) => { status?: number; body?: unknown; text?: string } | undefined;

/**
 * Replaces fetch with an in-memory API. Signed in as TEST_USER unless `me` says otherwise.
 * Returns the list of calls so tests can assert what was sent.
 */
export function mockApi(
  options: {
    me?: CurrentUser | null;
    handler?: Handler;
    /** How long an answer takes, in milliseconds; a slow server shows what waits for it. */
    delay?: (call: MockCall) => number;
  } = {},
) {
  let me = options.me === undefined ? TEST_USER : options.me;
  const calls: MockCall[] = [];

  const answer = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  let wait = 0;
  const respond = (status: number, body?: unknown) =>
    wait > 0
      ? new Promise<Response>((resolve) => {
          setTimeout(() => {
            resolve(answer(status, body));
          }, wait);
        })
      : Promise.resolve(answer(status, body));

  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const path = url.replace(/^\/api/, "");
      const method = init?.method ?? "GET";
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      const call = { method, path, body };
      calls.push(call);
      wait = options.delay?.(call) ?? 0;

      const custom = options.handler?.(call);
      if (custom?.text !== undefined) {
        return Promise.resolve(
          new Response(custom.text, {
            status: custom.status ?? 200,
            headers: { "Content-Type": "application/x-ndjson; charset=utf-8" },
          }),
        );
      }
      if (custom) return respond(custom.status ?? 200, custom.body);

      if (path === "/auth/me") {
        return me
          ? respond(200, me)
          : respond(401, { statusCode: 401, code: "UNAUTHENTICATED", message: "Sign-in required" });
      }
      if (path === "/auth/logout") {
        me = null;
        return respond(204);
      }
      if (path === "/profile" && method === "PATCH" && me) {
        me = { ...me, ...(body as Partial<CurrentUser>) };
        return respond(200, me);
      }
      // The shell loads the project list on every page; it is empty unless a test provides one.
      if (method === "GET" && ["/projects", "/labels", "/folders"].includes(path)) {
        return respond(200, []);
      }
      // Nobody waits for an approval (D13) unless a test says otherwise.
      if (method === "GET" && /^\/(approvals\/waiting|tasks\/[^/]+\/approvals)$/.test(path)) {
        return respond(200, []);
      }
      // No task is named by a note (C19) unless a test says otherwise.
      if (method === "GET" && /^\/tasks\/[^/]+\/notes$/.test(path)) return respond(200, []);
      // Nothing is pinned and no filter is saved (B7, G6) unless a test says otherwise.
      if (method === "GET" && path === "/saved-filters") return respond(200, []);
      if (method === "GET" && path === "/favorites") return respond(200, { projectIds: [] });
      if (method === "GET" && ["/task-templates", "/project-templates"].includes(path)) {
        return respond(200, []);
      }
      if (method === "GET" && path === "/inbox") return respond(200, TEST_INBOX);
      // The AI is off unless a test switches it on: no AI button anywhere.
      if (method === "GET" && path.startsWith("/ai/status")) {
        return respond(200, {
          available: false,
          blockedBy: "OFF",
          remainingToday: 0,
          images: false,
          voice: false,
          webSearch: false,
        });
      }
      // Two-factor sign-in (I4): voluntary and not set up, unless a test says otherwise.
      if (method === "GET" && path === "/auth/two-factor") {
        return respond(200, {
          enabled: false,
          required: false,
          available: true,
          recoveryCodesLeft: 0,
        });
      }
      if (method === "GET" && path === "/auth/policy") {
        return respond(200, { required: false, requiredBySetting: false, publicMode: false });
      }
      // The sign-in with Microsoft (F2) is not set up, unless a test says otherwise.
      if (method === "GET" && path === "/auth/options") {
        return respond(200, { microsoft: false, passkeyOrigin: null });
      }
      if (method === "GET" && path === "/auth/passkeys") {
        return respond(200, { passkeys: [], origin: null });
      }
      if (method === "GET" && path === "/auth/microsoft") {
        return respond(200, { name: null, linkedAt: null });
      }
      // No mailbox for tasks (F6), unless a test says otherwise.
      if (method === "GET" && path === "/me/mail-address") return respond(200, { address: null });
      if (method === "GET" && path === "/system/mail-inbox") {
        return respond(200, {
          settings: null,
          status: {
            lastRunAt: null,
            lastError: null,
            lastErrorAt: null,
            day: null,
            created: 0,
            dropped: {},
          },
        });
      }
      if (method === "GET" && path === "/system/microsoft") {
        return respond(200, {
          enabled: false,
          tenantId: null,
          clientId: null,
          hasSecret: false,
          secretHint: null,
          redirectUri: null,
        });
      }
      // An empty audit log (I5) and no sign-ins yet, unless a test says otherwise.
      if (method === "GET" && path.startsWith("/audit")) {
        return respond(200, { entries: [], next: null });
      }
      if (method === "GET" && path === "/auth/sign-ins") return respond(200, []);
      // No access tokens (F5) and no calendar subscription (F4) unless a test says otherwise.
      if (method === "GET" && path === "/auth/tokens") return respond(200, []);
      if (method === "GET" && path === "/external-calendars") return respond(200, []);
      if (method === "GET" && path === "/external-calendars/today") {
        return respond(200, { day: "2026-11-26", events: [], failed: [] });
      }
      if (method === "GET" && path === "/calendar/feed") return respond(200, { feed: null });
      // Webhooks (F5) are not allowed unless a test says otherwise.
      if (method === "GET" && path === "/webhooks/status") return respond(200, { enabled: false });
      if (method === "GET" && path === "/system/webhooks") {
        return respond(200, { enabled: false, internalHosts: [] });
      }
      // Nothing was used yet (K7) unless a test says otherwise.
      if (method === "GET" && path.startsWith("/ai/usage/calls")) {
        return respond(200, { calls: [], next: null });
      }
      if (method === "GET" && path.startsWith("/ai/usage")) {
        return respond(200, {
          month: "2026-11",
          months: ["2026-11"],
          total: { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
          users: [],
          functions: [],
        });
      }
      // The bell in the header: nothing unread unless a test says otherwise.
      if (method === "GET" && path === "/notifications/count") return respond(200, { unread: 0 });
      if (method === "GET" && path === "/notifications") return respond(200, []);
      // A project has no own fields (A15) unless a test gives it some.
      if (method === "GET" && /^\/projects\/[^/]+\/fields$/.test(path)) return respond(200, []);
      // Nor buttons (E4).
      if (method === "GET" && /^\/projects\/[^/]+\/buttons$/.test(path)) return respond(200, []);
      // Nor rules (E3).
      if (method === "GET" && /^\/projects\/[^/]+\/rules$/.test(path)) return respond(200, []);
      // Nor a form (E5).
      if (method === "GET" && /^\/projects\/[^/]+\/form$/.test(path)) {
        return respond(200, {
          enabled: false,
          token: null,
          title: "",
          intro: "",
          askDescription: true,
          askDue: false,
          assigneeId: null,
          columnId: null,
          labelIds: [],
        });
      }
      // "Mein Tag" is empty unless a test fills it; the task view asks for it as well.
      if (method === "GET" && path === "/my-day") {
        return respond(200, { day: "2026-11-26", tasks: [], suggestions: [], schedule: [] });
      }
      if (method === "GET" && /^\/tasks\/[^/]+\/(comments|reminders)$/.test(path)) {
        return respond(200, []);
      }
      if (method === "GET" && path === "/views/counts") {
        return respond(200, {
          today: 0,
          planned: 0,
          important: 0,
          assigned: 0,
          overdue: 0,
          inbox: 0,
          myDay: 0,
        });
      }
      if (method === "GET" && path.startsWith("/views/")) return respond(200, []);
      if (method === "GET" && path === "/attachments/limits") {
        return respond(200, { maxBytes: 25 * 1024 * 1024, extensions: ["pdf", "png", "txt"] });
      }
      if (method === "GET" && /^\/projects\/[^/]+\/board$/.test(path)) {
        return respond(200, { columns: [], tasks: [] });
      }
      return respond(404, {
        statusCode: 404,
        code: "NOT_FOUND",
        message: `No mock for ${method} ${path}`,
      });
    }),
  );
  return { calls, setMe: (next: CurrentUser | null) => (me = next) };
}
