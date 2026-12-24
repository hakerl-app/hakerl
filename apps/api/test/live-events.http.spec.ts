import type { AddressInfo } from "node:net";

import {
  type ColumnInfo,
  type LiveEvent,
  liveEventSchema,
  TAB_HEADER,
  type TaskDetails,
} from "@hakerl/shared";
import type { Test } from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";

import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";
import { png } from "./pictures.js";

// D6, the hints over the live connection: after a change that another person's screen shows,
// the people with access hear of it, with ids only and with the tab the change came from.
// Cast: Anna owns the project (and is an admin, for the labels), Max may edit it, Sara has
// no access. Anna makes the changes from her browser tab "tab-a"; Max and Sara listen.

type Who = "anna" | "max" | "sara";

/** The tab Anna's changes come from. */
const TAB = "tab-a";
/** The title of the task on the board; no hint may carry it. */
const TITLE = "Vertrag Zebra prüfen";

/** What the tests find on the board when they start. */
interface Board {
  readonly projectId: string;
  /** "Offen", "In Arbeit" and the done column "Erledigt", in this order. */
  readonly columns: { readonly open: string; readonly doing: string; readonly done: string };
  /** The task TITLE in "Offen", with the label. */
  readonly taskId: string;
  readonly labelId: string;
}

/** One open live connection and what came over it. */
interface Inbox {
  readonly socket: WebSocket;
  /** Every message after "hello", in the order it came. */
  readonly messages: LiveEvent[];
}

/** The message a test waits for; what is left out may be anything. */
interface Wanted {
  readonly type: LiveEvent["type"];
  readonly projectId?: string;
  /** A task that must be among the event's taskIds. */
  readonly taskId?: string;
  /** The tab the change came from; null for none. */
  readonly origin?: string | null;
}

let t: TestApp;
let port: number;
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const open: WebSocket[] = [];
let board: Board;
let max: Inbox;
let sara: Inbox;

const own = () => `http://127.0.0.1:${String(port)}`;

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Anna's request from no particular tab: preparation, whose hints the tests do not wait for. */
const asAnna = (request: Test): Test => request.set("Cookie", cookies.anna);

/** Anna's request from her tab "tab-a": the change a test is about. */
const fromTab = (request: Test): Test => asAnna(request).set(TAB_HEADER, TAB);

/** Opens the live connection as a browser would, with the cookie and its own origin. */
async function connect(cookie: string): Promise<Inbox> {
  const socket = new WebSocket(`ws://127.0.0.1:${String(port)}/api/live`, {
    headers: { Cookie: cookie, Origin: own() },
  });
  open.push(socket);
  const messages: LiveEvent[] = [];
  await new Promise<void>((resolve, reject) => {
    socket.on("message", (data: Buffer) => {
      const event = JSON.parse(data.toString()) as LiveEvent;
      if (event.type === "hello") resolve();
      else messages.push(event);
    });
    socket.on("error", reject);
    socket.on("close", (code) => {
      reject(new Error(`The live connection closed with ${String(code)}`));
    });
  });
  return { socket, messages };
}

function matches(event: LiveEvent, wanted: Wanted): boolean {
  if (event.type !== wanted.type) return false;
  if (wanted.origin !== undefined && (event.type === "hello" || event.origin !== wanted.origin)) {
    return false;
  }
  if (wanted.projectId === undefined) return true;
  return (
    event.type === "project" &&
    event.projectId === wanted.projectId &&
    (wanted.taskId === undefined || (event.taskIds ?? []).includes(wanted.taskId))
  );
}

/**
 * Waits (every 20 ms, at most 2 s) until a message like `wanted` came, at or after the
 * place `since` of the inbox.
 */
async function arrival(
  inbox: Inbox,
  wanted: Wanted,
  since = 0,
): Promise<{ event: LiveEvent; index: number }> {
  const look = (): { event: LiveEvent; index: number } | null => {
    for (let index = since; index < inbox.messages.length; index += 1) {
      const event = inbox.messages[index];
      if (event && matches(event, wanted)) return { event, index };
    }
    return null;
  };
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const found = look();
    if (found) return found;
    await pause(20);
  }
  const found = look();
  if (found) return found;
  throw new Error(
    `No message like ${JSON.stringify(wanted)} came within 2 s; there came ` +
      JSON.stringify(inbox.messages.slice(since)),
  );
}

/**
 * Waits 300 ms and asserts that nothing came in after the first `since` messages; with
 * `type`, nothing of that type.
 */
async function expectNothingMore(
  inbox: Inbox,
  since = inbox.messages.length,
  type?: LiveEvent["type"],
): Promise<void> {
  await pause(300);
  expect(
    inbox.messages.slice(since).filter((event) => type === undefined || event.type === type),
  ).toEqual([]);
}

/** Every message is one the schema knows, with ids only, and carries none of these texts. */
function expectIdsOnly(messages: readonly LiveEvent[], texts: readonly string[]): void {
  for (const message of messages) {
    expect(liveEventSchema.safeParse(message).success, JSON.stringify(message)).toBe(true);
    for (const text of texts) expect(JSON.stringify(message)).not.toContain(text);
  }
}

/** Adds a checklist item as preparation; returns its id. */
async function addItem(taskId: string, title: string): Promise<string> {
  const response = await asAnna(post(t.app, `/api/tasks/${taskId}/subtasks`))
    .send({ title })
    .expect(201);
  return response.body.subtasks[0].id;
}

/** Writes a comment as preparation; returns its id. */
async function addComment(taskId: string, body: string): Promise<string> {
  const response = await asAnna(post(t.app, `/api/tasks/${taskId}/comments`))
    .send({ body })
    .expect(201);
  return response.body.id;
}

beforeAll(async () => {
  t = await createTestApp();
  await t.app.listen(0, "127.0.0.1");
  port = (t.app.getHttpServer().address() as AddressInfo).port;
});

beforeEach(async () => {
  for (const socket of open.splice(0)) socket.terminate();
  await resetDatabase(t.prisma);
  ids.anna = (
    await t.createUser({ email: "anna@example.com", name: "Anna Kern", role: "ADMIN" })
  ).id;
  ids.max = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
  ids.sara = (await t.createUser({ email: "sara@example.com", name: "Sara Vogel" })).id;
  for (const who of ["anna", "max", "sara"] as const) {
    cookies[who] = await t.login(`${who}@example.com`);
  }

  const project = await asAnna(post(t.app, "/api/projects"))
    .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
    .expect(201);
  const projectId: string = project.body.id;
  await asAnna(put(t.app, `/api/projects/${projectId}/shares`))
    .send({ users: [{ userId: ids.max, role: "EDIT" }] })
    .expect(200);
  const columns = (await asAnna(get(t.app, `/api/projects/${projectId}/board`)).expect(200)).body
    .columns as ColumnInfo[];
  const task = await asAnna(post(t.app, `/api/projects/${projectId}/tasks`))
    .send({ title: TITLE })
    .expect(201);
  const label = await asAnna(post(t.app, "/api/labels"))
    .send({ name: "Dringend", color: "blau" })
    .expect(201);
  await asAnna(patch(t.app, `/api/tasks/${task.body.id}`))
    .send({ labelIds: [label.body.id] })
    .expect(200);
  board = {
    projectId,
    columns: { open: columns[0]!.id, doing: columns[1]!.id, done: columns[2]!.id },
    taskId: task.body.id,
    labelId: label.body.id,
  };

  max = await connect(cookies.max);
  sara = await connect(cookies.sara);
  // What the preparation set off has gone out by now: every test starts with empty inboxes.
  await pause(100);
  max.messages.splice(0);
  sara.messages.splice(0);
});

afterAll(async () => {
  for (const socket of open.splice(0)) socket.terminate();
  await t.close();
});

/** A change of the board: Max hears of the project, Sara of nothing. */
interface BoardChange {
  readonly name: string;
  /**
   * Makes the change as Anna from tab-a, after what it needs.
   *
   * @returns the task the hint must name, if any, and the texts it must not carry
   */
  readonly make: (board: Board) => Promise<{ taskId?: string; texts: readonly string[] }>;
}

const boardChanges: readonly BoardChange[] = [
  {
    name: "creating a task",
    make: async ({ projectId }) => {
      const title = "Angebot Zebra schreiben";
      const created = await fromTab(post(t.app, `/api/projects/${projectId}/tasks`))
        .send({ title })
        .expect(201);
      return { taskId: created.body.id, texts: [title] };
    },
  },
  {
    name: "changing the title",
    make: async ({ taskId }) => {
      const title = "Vertrag Zebra unterschreiben";
      await fromTab(patch(t.app, `/api/tasks/${taskId}`))
        .send({ title })
        .expect(200);
      return { taskId, texts: [TITLE, title] };
    },
  },
  {
    name: "moving the card to another column",
    make: async ({ taskId, columns }) => {
      await fromTab(patch(t.app, `/api/tasks/${taskId}`))
        .send({ columnId: columns.doing })
        .expect(200);
      return { taskId, texts: [TITLE, "In Arbeit"] };
    },
  },
  {
    name: "checking the task off",
    make: async ({ taskId }) => {
      await fromTab(patch(t.app, `/api/tasks/${taskId}`))
        .send({ done: true })
        .expect(200);
      return { taskId, texts: [TITLE] };
    },
  },
  {
    name: "putting the task into the trash",
    make: async ({ taskId }) => {
      await fromTab(del(t.app, `/api/tasks/${taskId}`)).expect(204);
      return { taskId, texts: [TITLE] };
    },
  },
  {
    name: "restoring the task from the trash",
    make: async ({ taskId }) => {
      await asAnna(del(t.app, `/api/tasks/${taskId}`)).expect(204);
      await fromTab(post(t.app, `/api/tasks/${taskId}/restore`)).expect(200);
      return { taskId, texts: [TITLE] };
    },
  },
  {
    name: "deleting the task in the trash for good",
    make: async ({ taskId }) => {
      await asAnna(del(t.app, `/api/tasks/${taskId}`)).expect(204);
      await fromTab(del(t.app, `/api/trash/tasks/${taskId}`)).expect(204);
      return { taskId, texts: [TITLE] };
    },
  },
  {
    name: "adding a column",
    make: async ({ projectId }) => {
      const name = "Prüfung Zebra";
      await fromTab(post(t.app, `/api/projects/${projectId}/columns`))
        .send({ name })
        .expect(201);
      return { texts: [name] };
    },
  },
  {
    name: "renaming a column",
    make: async ({ columns }) => {
      const name = "Warten Zebra";
      await fromTab(patch(t.app, `/api/columns/${columns.doing}`))
        .send({ name })
        .expect(200);
      return { texts: [name, "In Arbeit"] };
    },
  },
  {
    name: "deleting a column",
    make: async ({ columns }) => {
      await fromTab(del(t.app, `/api/columns/${columns.doing}`)).expect(200);
      return { texts: ["In Arbeit"] };
    },
  },
  {
    name: "adding a checklist item",
    make: async ({ taskId }) => {
      const title = "Unterschrift Zebra einholen";
      await fromTab(post(t.app, `/api/tasks/${taskId}/subtasks`))
        .send({ title })
        .expect(201);
      return { taskId, texts: [TITLE, title] };
    },
  },
  {
    name: "ticking a checklist item",
    make: async ({ taskId }) => {
      const title = "Unterschrift Zebra einholen";
      const itemId = await addItem(taskId, title);
      await fromTab(patch(t.app, `/api/subtasks/${itemId}`))
        .send({ done: true })
        .expect(200);
      return { taskId, texts: [TITLE, title] };
    },
  },
  {
    name: "removing a checklist item",
    make: async ({ taskId }) => {
      const title = "Unterschrift Zebra einholen";
      const itemId = await addItem(taskId, title);
      await fromTab(del(t.app, `/api/subtasks/${itemId}`)).expect(200);
      return { taskId, texts: [TITLE, title] };
    },
  },
  {
    name: "writing a comment",
    make: async ({ taskId }) => {
      const body = "Kunde Zebra ruft morgen an.";
      await fromTab(post(t.app, `/api/tasks/${taskId}/comments`))
        .send({ body })
        .expect(201);
      return { taskId, texts: [TITLE, body] };
    },
  },
  {
    name: "editing a comment",
    make: async ({ taskId }) => {
      const before = "Kunde Zebra ruft morgen an.";
      const after = "Kunde Zebra ruft übermorgen an.";
      const commentId = await addComment(taskId, before);
      await fromTab(patch(t.app, `/api/comments/${commentId}`))
        .send({ body: after })
        .expect(200);
      return { taskId, texts: [TITLE, before, after] };
    },
  },
  {
    name: "deleting a comment",
    make: async ({ taskId }) => {
      const body = "Kunde Zebra ruft morgen an.";
      const commentId = await addComment(taskId, body);
      await fromTab(del(t.app, `/api/comments/${commentId}`)).expect(204);
      return { taskId, texts: [TITLE, body] };
    },
  },
  {
    name: "adding a link",
    make: async ({ taskId }) => {
      const title = "Preisliste Zebra";
      await fromTab(post(t.app, `/api/tasks/${taskId}/links`))
        .send({ url: "https://wiki.example.com/zebra", title })
        .expect(201);
      return { taskId, texts: [TITLE, title, "wiki.example.com"] };
    },
  },
  {
    name: "setting the limit of a column (C13)",
    make: async ({ columns }) => {
      await fromTab(patch(t.app, `/api/columns/${columns.doing}`))
        .send({ limit: 3 })
        .expect(200);
      return { texts: [] };
    },
  },
  {
    name: "making a picture the cover of the task (C15)",
    make: async ({ taskId }) => {
      const name = "Zebra-Foto.png";
      const uploaded = await asAnna(post(t.app, `/api/tasks/${taskId}/attachments`))
        .query({ name })
        .set("Content-Type", "application/octet-stream")
        .send(png(800, 600))
        .expect(201);
      const picture = (uploaded.body as TaskDetails).attachments.find(
        (entry) => entry.name === name,
      );
      await pause(100);
      max.messages.splice(0);
      await fromTab(put(t.app, `/api/attachments/${picture?.id ?? ""}/cover`))
        .set("Content-Type", "image/png")
        .send(png(64, 48))
        .expect(200);
      return { taskId, texts: [TITLE, name] };
    },
  },
  {
    name: "moving the task to „Sofort tun“ in the matrix (B10)",
    make: async ({ taskId }) => {
      await fromTab(patch(t.app, `/api/tasks/${taskId}`))
        .send({ starred: true, priority: "HIGH" })
        .expect(200);
      return { taskId, texts: [TITLE] };
    },
  },
];

describe("hints about the board (D6)", () => {
  it.each(boardChanges)(
    "$name: Max hears of it with ids only and without Anna's tab, Sara of nothing",
    async ({ make }) => {
      const { taskId, texts } = await make(board);
      await arrival(max, {
        type: "project",
        projectId: board.projectId,
        origin: null,
        ...(taskId === undefined ? {} : { taskId }),
      });
      await expectNothingMore(sara, 0);
      expectIdsOnly(max.messages, texts);
    },
  );

  it("tells the readers of a further project of a task about it, with that project only (A17)", async () => {
    const further = (
      await asAnna(post(t.app, "/api/projects"))
        .send({ name: "Weiteres Projekt", visibility: "PRIVATE" })
        .expect(201)
    ).body.id as string;
    await asAnna(put(t.app, `/api/projects/${further}/shares`))
      .send({ users: [{ userId: ids.sara, role: "READ" }] })
      .expect(200);
    await asAnna(post(t.app, `/api/tasks/${board.taskId}/projects`))
      .send({ projectId: further })
      .expect(201);
    await arrival(sara, { type: "project", projectId: further, taskId: board.taskId });
    const since = sara.messages.length;
    await fromTab(patch(t.app, `/api/tasks/${board.taskId}`))
      .send({ priority: "HIGH" })
      .expect(200);
    await arrival(sara, { type: "project", projectId: further, taskId: board.taskId }, since);
    await arrival(max, { type: "project", projectId: board.projectId, taskId: board.taskId });
    // Sara never hears of the task's own project, which she does not see.
    expect(JSON.stringify(sara.messages)).not.toContain(board.projectId);
    expectIdsOnly(sara.messages, [TITLE, "Kunden-Onboarding"]);
  });

  it("tells the colour of a project (C15) to who sees the project, not to Sara", async () => {
    await fromTab(patch(t.app, `/api/projects/${board.projectId}`))
      .send({ color: "gruen" })
      .expect(200);
    // "projects" loads projects, board and views again: the stripe of the cards changes too.
    await arrival(max, { type: "projects", origin: null });
    await expectNothingMore(sara, 0);
    expectIdsOnly(max.messages, ["gruen", "Kunden-Onboarding"]);
  });

  it("gives the tab to the connections of who made the change only, never to the others", async () => {
    const anna = await connect(cookies.anna);
    await fromTab(patch(t.app, `/api/tasks/${board.taskId}`))
      .send({ title: "Vertrag Zebra kürzen" })
      .expect(200);
    const task = { type: "project", projectId: board.projectId, taskId: board.taskId } as const;
    await arrival(anna, { ...task, origin: TAB });
    await arrival(max, { ...task, origin: null });
    // The same for the hints to everybody and to some users.
    await fromTab(post(t.app, "/api/labels")).send({ name: "Zebra", color: "blau" }).expect(201);
    await arrival(anna, { type: "labels", origin: TAB });
    await arrival(max, { type: "labels", origin: null });
    await arrival(sara, { type: "labels", origin: null });
    await fromTab(post(t.app, `/api/projects/${board.projectId}/archive`)).expect(200);
    await arrival(anna, { type: "projects", origin: TAB });
    await arrival(max, { type: "projects", origin: null });
    const told = [...max.messages, ...sara.messages].map((event) =>
      event.type === "hello" ? null : event.origin,
    );
    expect(told).not.toContain(TAB);
  });

  it("tells the bell of everybody with a notification about a task that moves away", async () => {
    await asAnna(patch(t.app, `/api/tasks/${board.taskId}`))
      .send({ assigneeIds: [ids.max] })
      .expect(200);
    const assigned = await arrival(max, { type: "notifications" });
    const other = await asAnna(post(t.app, "/api/projects"))
      .send({ name: "Geheimprojekt", visibility: "PRIVATE" })
      .expect(201);
    await fromTab(patch(t.app, `/api/tasks/${board.taskId}`))
      .send({ projectId: other.body.id })
      .expect(200);
    // Max cannot see the task any more: his bell is counted again.
    await arrival(max, { type: "notifications", origin: null }, assigned.index + 1);
  });

  it("gives origin null for a tab header that is no tab id", async () => {
    const anna = await connect(cookies.anna);
    const title = "Vertrag Zebra ändern";
    await asAnna(patch(t.app, `/api/tasks/${board.taskId}`))
      .set(TAB_HEADER, "bad tab!")
      .send({ title })
      .expect(200);
    await arrival(anna, {
      type: "project",
      projectId: board.projectId,
      taskId: board.taskId,
      origin: null,
    });
    const { event } = await arrival(max, {
      type: "project",
      projectId: board.projectId,
      taskId: board.taskId,
      origin: null,
    });
    expect(event).toEqual({
      type: "project",
      projectId: board.projectId,
      taskIds: [board.taskId],
      origin: null,
    });
    expectIdsOnly(max.messages, [TITLE, title]);
  });

  it("tells the person named in a comment of a notification, not its author", async () => {
    const anna = await connect(cookies.anna);
    const body = "Bitte prüfen, @Max Steiner";
    await fromTab(post(t.app, `/api/tasks/${board.taskId}/comments`))
      .send({ body, mentionIds: [ids.max] })
      .expect(201);
    const { event } = await arrival(max, { type: "notifications", origin: null });
    expect(event).toEqual({ type: "notifications", origin: null });
    // Anna's own connection hears of the board with her tab, to skip what she did herself.
    await arrival(anna, {
      type: "project",
      projectId: board.projectId,
      taskId: board.taskId,
      origin: TAB,
    });
    await Promise.all([expectNothingMore(anna, 0, "notifications"), expectNothingMore(sara, 0)]);
    expectIdsOnly([...max.messages, ...anna.messages], [TITLE, "Bitte prüfen"]);
  });
});

describe("hints about the labels (D6)", () => {
  const labelChanges: readonly BoardChange[] = [
    {
      name: "renaming a label the board uses",
      make: async ({ labelId }) => {
        const name = "Eilig Zebra";
        await fromTab(patch(t.app, `/api/labels/${labelId}`))
          .send({ name })
          .expect(200);
        return { texts: [name, "Dringend"] };
      },
    },
    {
      name: "deleting a label the board uses",
      make: async ({ labelId }) => {
        await fromTab(del(t.app, `/api/labels/${labelId}`)).expect(204);
        return { texts: ["Dringend"] };
      },
    },
  ];

  it.each(labelChanges)(
    "$name: everybody connected hears of the labels, Sara too, and of nothing else",
    async ({ make }) => {
      const { texts } = await make(board);
      await arrival(max, { type: "labels", origin: null });
      await arrival(sara, { type: "labels", origin: null });
      await Promise.all([expectNothingMore(max), expectNothingMore(sara)]);
      expect(max.messages).toEqual([{ type: "labels", origin: null }]);
      expect(sara.messages).toEqual([{ type: "labels", origin: null }]);
      expectIdsOnly([...max.messages, ...sara.messages], texts);
    },
  );
});

describe("hints about the project list (D6)", () => {
  it("archiving the project: Max hears of his projects, Sara of nothing", async () => {
    await fromTab(post(t.app, `/api/projects/${board.projectId}/archive`)).expect(200);
    await arrival(max, { type: "projects", origin: null });
    await expectNothingMore(sara, 0);
    expectIdsOnly(max.messages, ["Kunden-Onboarding"]);
  });

  it("tells Sara when she gets the project and when she loses it, and nothing after", async () => {
    const shares = `/api/projects/${board.projectId}/shares`;
    await fromTab(put(t.app, shares))
      .send({
        users: [
          { userId: ids.max, role: "EDIT" },
          { userId: ids.sara, role: "READ" },
        ],
      })
      .expect(200);
    const shared = await arrival(sara, { type: "projects", origin: null });
    // Max had access before and keeps it: his list is worked out again as well.
    await arrival(max, { type: "projects", origin: null });

    // While she has access, she hears of the board.
    const task = { type: "project", projectId: board.projectId, taskId: board.taskId } as const;
    await fromTab(patch(t.app, `/api/tasks/${board.taskId}`))
      .send({ title: "Vertrag Zebra lesen" })
      .expect(200);
    const seen = await arrival(sara, { ...task, origin: null }, shared.index + 1);
    const maxSeen = await arrival(max, { ...task, origin: null });

    await fromTab(put(t.app, shares))
      .send({ users: [{ userId: ids.max, role: "EDIT" }] })
      .expect(200);
    await arrival(sara, { type: "projects", origin: null }, seen.index + 1);

    // Later changes of the board pass her by.
    await fromTab(patch(t.app, `/api/tasks/${board.taskId}`))
      .send({ done: true })
      .expect(200);
    await arrival(max, { ...task, origin: null }, maxSeen.index + 1);
    await expectNothingMore(sara);
    // After the unsharing exactly one hint: that her projects changed.
    expect(sara.messages.slice(seen.index + 1)).toEqual([{ type: "projects", origin: null }]);
    expectIdsOnly([...max.messages, ...sara.messages], [TITLE, "Vertrag Zebra lesen"]);
  });
});
