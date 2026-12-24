// @vitest-environment node
import type { TaskDetails, TaskSummary } from "@hakerl/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiRequestError, type RequestOptions } from "@/api/client";
import { memoryStore } from "@/test/memory-store";

import { isKept, KEEP_MS, OfflineLayer } from "./layer";

// H2: what works without a connection, and that nothing is sent twice, lost or shown to
// somebody else.

const ANNA = "0a4e7f4e-1111-4111-8111-000000000001";
const TOM = "0a4e7f4e-1111-4111-8111-000000000002";
const INBOX = "0a4e7f4e-2222-4222-8222-000000000001";
const PROJECT = "0a4e7f4e-2222-4222-8222-000000000002";
const TODO = "0a4e7f4e-3333-4333-8333-000000000001";
const DONE = "0a4e7f4e-3333-4333-8333-000000000002";
const ROUTER = "0a4e7f4e-4444-4444-8444-000000000001";

const me = { id: ANNA, name: "Anna Huber", initials: "AH", timezone: "Europe/Vienna" };
const router: TaskSummary = {
  id: ROUTER,
  projectId: PROJECT,
  columnId: TODO,
  title: "Router tauschen",
  done: false,
  position: 1,
  dueDate: null,
  dueAt: null,
  priority: "NONE",
  starred: false,
  assignees: [],
  labels: [],
  subtaskCount: 0,
  subtaskDoneCount: 0,
  attachmentCount: 0,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  customer: null,
};

/** A small server: answers by address, a list of what it was asked to change, and a plug. */
function server() {
  const answers: Record<string, unknown> = {
    "/auth/me": me,
    "/inbox": { id: INBOX, name: "Meine Aufgaben" },
    "/projects": [{ id: PROJECT, name: "Umzug" }],
    [`/projects/${PROJECT}/board`]: {
      columns: [
        { id: TODO, name: "Offen", position: 0, done: false },
        { id: DONE, name: "Erledigt", position: 1, done: true },
      ],
      tasks: [router],
    },
    "/views/today": [{ ...router, projectName: "Umzug", role: "EDIT" }],
    "/my-day": { day: "2026-12-23", tasks: [], suggestions: [], schedule: [] },
  };
  const state = {
    answers,
    online: true,
    changes: [] as { path: string; body: unknown; method: string }[],
    refuse: null as ((path: string) => ApiRequestError | null) | null,
    /** The change arrives, but its answer gets lost on the way. */
    loseNext: false,
    request: <T>(path: string, options: RequestOptions): Promise<T> => {
      if (!state.online) return Promise.reject(new ApiRequestError(0, "NETWORK", ""));
      const refused = state.refuse?.(path);
      if (refused) return Promise.reject(refused);
      if ((options.method ?? "GET") === "GET") {
        return path in answers
          ? Promise.resolve(structuredClone(answers[path]) as T)
          : Promise.reject(new ApiRequestError(404, "NOT_FOUND", ""));
      }
      state.changes.push({ path, body: options.body, method: options.method ?? "" });
      if (state.loseNext) {
        state.loseNext = false;
        state.online = false;
        return Promise.reject(new ApiRequestError(0, "NETWORK", ""));
      }
      return Promise.resolve({ ...router, id: "server-id" } as T);
    },
  };
  return state;
}

let store: ReturnType<typeof memoryStore>;
let net: ReturnType<typeof server>;
const layerFor = (more: Partial<ConstructorParameters<typeof OfflineLayer>[0]> = {}) =>
  new OfflineLayer({ store, request: net.request, userId: ANNA, ...more });
const get = <T>(layer: OfflineLayer, path: string) => layer.call<T>(path, {}, net.request);
const send = <T>(
  layer: OfflineLayer,
  method: "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
) => layer.call<T>(path, { method, body }, net.request);
const entries = (layer: OfflineLayer) => layer.getSnapshot().entries;
interface Board {
  tasks: TaskSummary[];
}
const BOARD = `/projects/${PROJECT}/board`;

/** A device that has seen everything and then loses the connection. */
async function inTheCellar(more = {}) {
  const layer = layerFor(more);
  for (const path of Object.keys(net.answers)) await get(layer, path);
  net.online = false;
  return layer;
}

beforeEach(() => {
  store = memoryStore();
  net = server();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T09:42:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("what is kept (H2)", () => {
  it("keeps lists and tasks, and nothing of files, administration, log, reports or security", () => {
    for (const path of ["/my-day", BOARD, `/tasks/${ROUTER}`, "/views/today"]) {
      expect(isKept(path), path).toBe(true);
    }
    for (const path of [
      "/admin/users",
      "/admin/audit",
      "/auth/two-factor",
      "/auth/passkeys",
      "/auth/sessions",
      "/api-tokens",
      "/reports/week",
      "/external-calendars/today",
      `/attachments/${ROUTER}`,
      `/tasks/${ROUTER}/attachments`,
      "/calendar-feed",
      "/ai/status",
    ]) {
      expect(isKept(path), path).toBe(false);
    }
  });

  it("answers without a connection with the last state and says how old it is", async () => {
    const layer = await inTheCellar();
    const at = Date.now();
    vi.setSystemTime(at + 3_600_000);
    const board = await get<Board>(layer, BOARD);
    expect(board.tasks.map((task) => task.title)).toEqual(["Router tauschen"]);
    expect(layer.getSnapshot().offline).toBe(true);
    expect(layer.stampOf(BOARD)).toBe(at);
    // The next start without a connection knows it as well.
    const later = layerFor();
    expect((await get<Board>(later, BOARD)).tasks).toHaveLength(1);
    expect(later.stampOf(BOARD)).toBe(at);
    expect(later.stampOf("")).toBe(at);
  });

  it("says that the rest needs a connection", async () => {
    const layer = await inTheCellar();
    await expect(get(layer, "/reports/week")).rejects.toMatchObject({ code: "OFFLINE" });
    await expect(
      send(layer, "PATCH", `/tasks/${ROUTER}`, { title: "Anders" }),
    ).rejects.toMatchObject({ code: "OFFLINE" });
    expect(entries(layer)).toEqual([]);
  });

  it("keeps nothing longer than seven days", async () => {
    await inTheCellar();
    vi.setSystemTime(Date.now() + KEEP_MS + 1);
    const layer = layerFor();
    await expect(get(layer, "/views/today")).rejects.toMatchObject({ code: "OFFLINE" });
    expect(store.all.size).toBe(0);
  });

  it("shows nothing of one person to another, and forgets it when a session ends", async () => {
    const annas = await inTheCellar();
    await send(annas, "POST", `/projects/${INBOX}/tasks`, { title: "Kabel" });
    const toms = layerFor({ userId: TOM });
    await expect(get(toms, BOARD)).rejects.toMatchObject({ code: "OFFLINE" });
    expect(entries(toms)).toEqual([]);

    // Anna's session was ended on the server: the data goes, what was not sent stays hers.
    net.online = true;
    net.refuse = () => new ApiRequestError(401, "UNAUTHENTICATED", "");
    const ended = vi.fn();
    const back = layerFor({ onEnded: ended });
    await expect(get(back, "/auth/me")).rejects.toMatchObject({ status: 401 });
    expect(ended).toHaveBeenCalled();
    expect(store.all.size).toBe(0);
    expect(await store.entries()).toHaveLength(1);
  });

  it("forgets a project the user may not see any more", async () => {
    const layer = await inTheCellar();
    net.online = true;
    net.answers["/projects"] = [];
    await get(layer, "/projects");
    expect(store.all.has(BOARD)).toBe(false);
    expect(store.all.has("/my-day")).toBe(true);
    // A single address that is refused goes as well.
    net.refuse = (path) =>
      path === "/views/today" ? new ApiRequestError(403, "FORBIDDEN", "") : null;
    await expect(get(layer, "/views/today")).rejects.toMatchObject({ status: 403 });
    expect(store.all.has("/views/today")).toBe(false);
  });
});

describe("a new task without a connection (H2)", () => {
  const add = (layer: OfflineLayer, title: string, project = PROJECT) =>
    send<TaskDetails>(layer, "POST", `/projects/${project}/tasks`, { title });

  it("stands in the lists at once and is sent when the connection is back, in order", async () => {
    const onBack = vi.fn();
    const layer = await inTheCellar({ onBack });
    const cable = await add(layer, "Kabel holen");
    vi.setSystemTime(Date.now() + 1000);
    await add(layer, "Dose setzen");
    const board = await get<Board>(layer, BOARD);
    expect(board.tasks.map((task) => task.title)).toEqual([
      "Router tauschen",
      "Kabel holen",
      "Dose setzen",
    ]);
    expect((await get<TaskDetails>(layer, `/tasks/${cable.id}`)).title).toBe("Kabel holen");
    expect(net.changes).toEqual([]);

    net.online = true;
    await layer.probe();
    await vi.waitFor(() => {
      expect(onBack).toHaveBeenCalled();
    });
    expect(net.changes.map(({ body }) => body)).toEqual([
      { title: "Kabel holen", clientKey: cable.id },
      expect.objectContaining({ title: "Dose setzen" }),
    ]);
    expect(entries(layer)).toEqual([]);
    expect(layer.getSnapshot()).toMatchObject({ offline: false, sending: false });
    // A page still open under the id of this device asks for the task of the server.
    net.answers["/tasks/server-id"] = router;
    expect((await get<TaskDetails>(layer, `/tasks/${cable.id}`)).title).toBe("Router tauschen");
  });

  it("carries the same key when the answer got lost", async () => {
    const layer = await inTheCellar();
    net.online = true;
    net.loseNext = true;
    await add(layer, "Kabel holen");
    const [first] = net.changes;
    net.online = true;
    await layer.probe();
    await vi.waitFor(() => {
      expect(entries(layer)).toEqual([]);
    });
    expect(net.changes).toHaveLength(2);
    expect((net.changes[1]?.body as { clientKey: string }).clientKey).toBe(
      (first?.body as { clientKey: string }).clientKey,
    );
  });

  it("counts as sent when the server says it was made before", async () => {
    const layer = await inTheCellar();
    await add(layer, "Kabel holen");
    net.online = true;
    net.refuse = (path) =>
      path.endsWith("/tasks") ? new ApiRequestError(409, "ALREADY_CREATED", "") : null;
    await layer.probe();
    await vi.waitFor(() => {
      expect(entries(layer)).toEqual([]);
    });
  });

  it("goes to 'Mein Tag' only while it is still that day", async () => {
    const layer = await inTheCellar();
    const task = await add(layer, "Kabel holen");
    const day = await send<{ tasks: TaskSummary[] }>(layer, "POST", "/my-day", { taskId: task.id });
    expect(day.tasks.map(({ title }) => title)).toEqual(["Kabel holen"]);
    vi.setSystemTime(Date.now() + 24 * 3_600_000);
    net.online = true;
    await layer.probe();
    await vi.waitFor(() => {
      expect(entries(layer)).toEqual([]);
    });
    expect(net.changes.map(({ path }) => path)).toEqual([`/projects/${PROJECT}/tasks`]);
  });

  it("can be ticked and taken back before it is sent", async () => {
    const layer = await inTheCellar();
    const task = await add(layer, "Kabel holen");
    const done = await send<TaskDetails>(layer, "PATCH", `/tasks/${task.id}`, { done: true });
    expect(done.done).toBe(true);
    expect(entries(layer)).toHaveLength(1);
    await expect(
      send(layer, "PATCH", `/tasks/${task.id}`, { title: "Anders" }),
    ).rejects.toMatchObject({ code: "OFFLINE" });
    await send(layer, "DELETE", `/tasks/${task.id}`);
    expect(entries(layer)).toEqual([]);
  });

  it.each([
    ["a tick", "PATCH", { done: true }],
    ["taking it back", "DELETE", undefined],
  ] as const)("does not lose %s while it is on its way", async (_, method, body) => {
    let midway: (() => Promise<unknown>) | null = null;
    const layer = await inTheCellar({
      request: async <T>(path: string, options: RequestOptions) => {
        const answer = await net.request<T>(path, options);
        if (options.method === "POST") await midway?.();
        return answer;
      },
    });
    const { id } = await add(layer, "Kabel holen");
    midway = () => send(layer, method, `/tasks/${id}`, body);
    net.online = true;
    await layer.flush();
    expect(entries(layer)).toEqual([]);
    expect(net.changes.slice(1)).toEqual([{ method, path: "/tasks/server-id", body }]);
  });

  it("stays with its reason when it is refused, does not hold up the rest, and can move", async () => {
    const layer = await inTheCellar();
    const cable = await add(layer, "Kabel holen");
    vi.setSystemTime(Date.now() + 1000);
    await add(layer, "Milch kaufen", INBOX);
    net.online = true;
    net.refuse = (path) =>
      path === `/projects/${PROJECT}/tasks` ? new ApiRequestError(404, "NOT_FOUND", "") : null;
    await layer.probe();
    await vi.waitFor(() => {
      expect(layer.getSnapshot().sending).toBe(false);
      expect(entries(layer)).toHaveLength(1);
    });
    expect(entries(layer)[0]).toMatchObject({
      id: cable.id,
      problem: { status: 404, code: "NOT_FOUND" },
    });
    // It is not shown as if it were there.
    expect((await get<Board>(layer, BOARD)).tasks).toHaveLength(1);
    // Nothing tries it again by itself.
    const tries = net.changes.length;
    await layer.flush();
    expect(net.changes).toHaveLength(tries);
    await layer.toInbox(cable.id);
    expect(net.changes.at(-1)).toMatchObject({
      path: `/projects/${INBOX}/tasks`,
      body: { title: "Kabel holen", clientKey: cable.id },
    });
    expect(entries(layer)).toEqual([]);
  });

  it("waits when the session is over, instead of being refused", async () => {
    const layer = await inTheCellar();
    await add(layer, "Kabel holen");
    net.online = true;
    net.refuse = (path) =>
      path.endsWith("/tasks") ? new ApiRequestError(401, "UNAUTHENTICATED", "") : null;
    await layer.probe();
    await layer.flush();
    expect(entries(layer)[0]?.problem).toBeUndefined();
  });
});

describe("a tick without a connection (H2)", () => {
  it("shows at once and is sent later; back again there is nothing to send", async () => {
    const layer = await inTheCellar();
    const done = await send<TaskDetails>(layer, "PATCH", `/tasks/${ROUTER}`, { done: true });
    expect(done).toMatchObject({ done: true, title: "Router tauschen" });
    // Only seen in a list: the page of the task must not show its description as empty.
    expect(layer.isPartial(done)).toBe(true);
    expect((await get<Board>(layer, BOARD)).tasks[0]).toMatchObject({ done: true, columnId: DONE });
    expect(await get(layer, "/views/today")).toEqual([]);

    await send(layer, "POST", `/tasks/${ROUTER}/undo-done`, { columnId: TODO, position: 1 });
    expect(entries(layer)).toEqual([]);

    await send(layer, "PATCH", `/tasks/${ROUTER}`, { done: true });
    net.online = true;
    await layer.probe();
    await vi.waitFor(() => {
      expect(entries(layer)).toEqual([]);
    });
    expect(net.changes).toEqual([
      { path: `/tasks/${ROUTER}`, method: "PATCH", body: { done: true } },
    ]);
  });

  it("does not work for a task this device does not know", async () => {
    const layer = await inTheCellar();
    await expect(
      send(layer, "PATCH", `/tasks/0a4e7f4e-4444-4444-8444-000000000009`, { done: true }),
    ).rejects.toMatchObject({ code: "OFFLINE" });
  });
});

it("asks past the layer once the user has signed out (H2)", async () => {
  const layer = await inTheCellar();
  await send(layer, "POST", `/projects/${INBOX}/tasks`, { title: "Kabel" });
  await layer.forget({ outbox: true });
  expect(store.all.size).toBe(0);
  expect(await store.entries()).toEqual([]);
  await expect(get(layer, "/my-day")).rejects.toMatchObject({ code: "NETWORK" });
});
