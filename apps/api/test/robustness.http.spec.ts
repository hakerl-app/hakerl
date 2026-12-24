import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import type { CommentInfo, TaskDetails } from "@hakerl/shared";
import { Logger } from "@nestjs/common";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { REQUEST_TIMEOUT_MS } from "../src/app.setup.js";
import { AttachmentsService } from "../src/attachments/attachments.service.js";
import { AttachmentsStorage } from "../src/attachments/attachments.storage.js";
import { ATTACHMENTS_SWEEP_JOB } from "../src/attachments/attachments.sweep.js";
import { loadEnv } from "../src/config/env.js";
import { QueueService } from "../src/queue/queue.service.js";
import { TrashService } from "../src/trash/trash.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Findings of the review of Phase 2, each pinned down by a test.
// Cast: Anna owns the project, Max reads, Tom edits, Fremd has no access, Chef is the admin.

const UNKNOWN = "018f0000-0000-7000-8000-000000000000";

let t: TestApp;
let dir: string;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
let taskId: string;

beforeAll(async () => {
  t = await createTestApp();
  dir = process.env["ATTACHMENTS_DIR"] ?? "";
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const name of await readdir(dir)) await rm(join(dir, name));
  for (const who of ["anna", "max", "tom", "fremd", "chef"] as const) {
    ids[who] = (
      await t.createUser({
        email: `${who}@example.com`,
        name: `${who[0]?.toUpperCase() ?? ""}${who.slice(1)} Muster`,
        role: who === "chef" ? "ADMIN" : "MEMBER",
      })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  const project = await post(t.app, "/api/projects")
    .set("Cookie", cookies.anna)
    .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
    .expect(201);
  projectId = project.body.id;
  await share([
    { userId: ids.max, role: "READ" },
    { userId: ids.tom, role: "EDIT" },
  ]);
  const task = await post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", cookies.anna)
    .send({ title: "Router tauschen" })
    .expect(201);
  taskId = task.body.id;
});

afterAll(async () => {
  await t.close();
});

const share = (users: { userId: string; role: "READ" | "EDIT" }[]) =>
  put(t.app, `/api/projects/${projectId}/shares`)
    .set("Cookie", cookies.anna)
    .send({ users })
    .expect(200);

const change = (who: Who, changes: object, id = taskId) =>
  patch(t.app, `/api/tasks/${id}`).set("Cookie", cookies[who]).send(changes);

const upload = (who: Who, name: string, content = Buffer.from("%PDF-1.7")) =>
  post(t.app, `/api/tasks/${taskId}/attachments`)
    .query({ name })
    .set("Cookie", cookies[who])
    .set("Content-Type", "application/octet-stream")
    .send(content);

describe("uploads survive a failing disk (review: write error crashed the process)", () => {
  it("fails the upload instead of the server when the file cannot be written", async () => {
    // A storage whose folder is gone: opening the file fails a moment after the upload began.
    const folder = await mkdtemp(join(tmpdir(), "hakerl-gone-"));
    const storage = new AttachmentsStorage(loadEnv({ ...process.env, ATTACHMENTS_DIR: folder }));
    await rm(folder, { recursive: true });
    // The body arrives in small pieces with pauses, as it does behind nginx.
    const slow = Readable.from(
      (async function* () {
        for (let piece = 0; piece < 5; piece += 1) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          yield Buffer.alloc(1024, 1);
        }
      })(),
    );
    await expect(storage.receive(slow, 1024 * 1024)).rejects.toMatchObject({ code: "ENOENT" });
    slow.destroy();
  });

  it("gives a large upload over a slow line an hour instead of five minutes", () => {
    const server = t.app.getHttpServer() as { requestTimeout: number };
    expect(server.requestTimeout).toBe(REQUEST_TIMEOUT_MS);
    expect(REQUEST_TIMEOUT_MS).toBe(3_600_000);
  });
});

describe("files without an attachment are swept away (review: orphans stayed for good)", () => {
  it("removes old orphans and nothing else", async () => {
    const kept = await upload("anna", "bleibt.pdf").expect(201);
    expect((kept.body as TaskDetails).attachments).toHaveLength(1);
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const [used] = await readdir(dir);
    // The file of a real attachment, old.
    await utimes(join(dir, used ?? ""), twoHoursAgo, twoHoursAgo);
    // An orphan from long ago, and one from a moment ago whose upload may still be running.
    const oldOrphan = "11111111-1111-4111-8111-111111111111";
    const freshOrphan = "22222222-2222-4222-8222-222222222222";
    await writeFile(join(dir, oldOrphan), "x");
    await utimes(join(dir, oldOrphan), twoHoursAgo, twoHoursAgo);
    await writeFile(join(dir, freshOrphan), "x");
    // Something that is not ours at all.
    await writeFile(join(dir, "README.txt"), "x");

    const service = t.app.get(AttachmentsService);
    expect(await service.sweepOrphans()).toBe(1);
    expect((await readdir(dir)).sort()).toEqual([freshOrphan, used, "README.txt"].sort());
    expect(await service.sweepOrphans()).toBe(0);
    expect(t.app.get(QueueService).jobNames).toContain(ATTACHMENTS_SWEEP_JOB);
  });
});

describe("a part of a foreign task looks exactly like one that does not exist (review)", () => {
  it("answers alike for attachments, comments and checklist items", async () => {
    const withFile = await upload("anna", "Vertrag.pdf").expect(201);
    const attachmentId = (withFile.body as TaskDetails).attachments[0]?.id ?? "";
    const comment = await post(t.app, `/api/tasks/${taskId}/comments`)
      .set("Cookie", cookies.anna)
      .send({ body: "Vertraulich" })
      .expect(201);
    const withItem = await post(t.app, `/api/tasks/${taskId}/subtasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Schritt" })
      .expect(201);
    const subtaskId = (withItem.body as TaskDetails).subtasks[0]?.id ?? "";

    for (const who of ["fremd", "chef"] as const) {
      const pairs = [
        (id: string) => get(t.app, `/api/attachments/${id}/file`),
        (id: string) => del(t.app, `/api/attachments/${id}`),
      ].map((call) => [call(attachmentId), call(UNKNOWN)] as const);
      pairs.push(
        [
          patch(t.app, `/api/comments/${comment.body.id}`).send({ body: "x" }),
          patch(t.app, `/api/comments/${UNKNOWN}`).send({ body: "x" }),
        ],
        [del(t.app, `/api/comments/${comment.body.id}`), del(t.app, `/api/comments/${UNKNOWN}`)],
        [
          patch(t.app, `/api/subtasks/${subtaskId}`).send({ done: true }),
          patch(t.app, `/api/subtasks/${UNKNOWN}`).send({ done: true }),
        ],
        [del(t.app, `/api/subtasks/${subtaskId}`), del(t.app, `/api/subtasks/${UNKNOWN}`)],
      );
      for (const [foreign, unknown] of pairs) {
        const first = await foreign.set("Cookie", cookies[who]).expect(404);
        const second = await unknown.set("Cookie", cookies[who]).expect(404);
        expect(first.body).toEqual(second.body);
      }
    }
  });
});

describe("text that the database cannot store is refused as invalid (review: NUL gave a 500)", () => {
  it("answers 400 for NUL characters anywhere in a request", async () => {
    const refused = await post(t.app, `/api/tasks/${taskId}/comments`)
      .set("Cookie", cookies.anna)
      .send({ body: "vor\u0000nach" })
      .expect(400);
    expect(refused.body).toMatchObject({ code: "INVALID_INPUT" });
    await change("anna", { title: "Titel\u0000" }).expect(400);
    await change("anna", { description: "\u0000" }).expect(400);
    await post(t.app, `/api/tasks/${taskId}/subtasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "a\u0000b" })
      .expect(400);
    await post(t.app, "/api/labels")
      .set("Cookie", cookies.anna)
      .send({ name: "a\u0000b", color: "blau" })
      .expect(400);
    await post(t.app, `/api/tasks/${taskId}/links`)
      .set("Cookie", cookies.anna)
      .send({ url: "https://example.com/", title: "a\u0000b" })
      .expect(400);
    expect(await t.prisma.comment.count()).toBe(0);
  });
});

describe("links may point into the local network (review: intranet hosts were refused)", () => {
  it.each([
    "http://192.168.1.10/",
    "http://nas:5000/freigabe",
    "http://localhost:8080/",
    "https://[::1]/status",
    "http://intranet/wiki?seite=Router",
    "https://wiki.example.com/a",
  ])("accepts %s", async (url) => {
    const response = await post(t.app, `/api/tasks/${taskId}/links`)
      .set("Cookie", cookies.anna)
      .send({ url })
      .expect(201);
    expect((response.body as TaskDetails).attachments.at(-1)).toMatchObject({ kind: "LINK", url });
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,x",
    "file:///etc/passwd",
    "ftp://nas/x",
    "http://",
    "nas:5000",
  ])("still refuses %s", async (url) => {
    await post(t.app, `/api/tasks/${taskId}/links`)
      .set("Cookie", cookies.anna)
      .send({ url })
      .expect(400);
  });
});

describe("somebody who lost access stays assigned without blocking others (review)", () => {
  it("lets the list change around a person without access", async () => {
    await change("anna", { assigneeIds: [ids.tom] }).expect(200);
    // Tom is taken out of the project and his account is blocked.
    await share([{ userId: ids.max, role: "READ" }]);
    await patch(t.app, `/api/users/${ids.tom}`)
      .set("Cookie", cookies.chef)
      .send({ disabled: true })
      .expect(200);

    // The interface sends the whole list: Tom stays, Max is added.
    const added = await change("anna", { assigneeIds: [ids.tom, ids.max] }).expect(200);
    expect((added.body as TaskDetails).assignees.map((person) => person.id).sort()).toEqual(
      [ids.tom, ids.max].sort(),
    );
    // Newly assigning somebody without access is still refused, also Tom on another task.
    const refused = await change("anna", { assigneeIds: [ids.tom, ids.max, ids.fremd] }).expect(
      400,
    );
    expect(refused.body).toMatchObject({ code: "ASSIGNEE_WITHOUT_ACCESS" });
    const other = await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Andere Aufgabe" })
      .expect(201);
    await change("anna", { assigneeIds: [ids.tom] }, other.body.id).expect(400);
    // Tom can be taken off; after that he cannot come back.
    await change("anna", { assigneeIds: [ids.max] }).expect(200);
    await change("anna", { assigneeIds: [ids.tom, ids.max] }).expect(400);
  });
});

describe("editing a comment keeps who it was addressed to (review)", () => {
  async function comment(who: Who, body: string, mentionIds: string[]): Promise<CommentInfo> {
    const response = await post(t.app, `/api/tasks/${taskId}/comments`)
      .set("Cookie", cookies[who])
      .send({ body, mentionIds })
      .expect(201);
    return response.body as CommentInfo;
  }
  const edit = (who: Who, id: string, body: string, mentionIds: string[]) =>
    patch(t.app, `/api/comments/${id}`).set("Cookie", cookies[who]).send({ body, mentionIds });

  it("keeps a mention under the name written back then, after a rename", async () => {
    const created = await comment("tom", "@Max Muster bitte prüfn", [ids.max]);
    await t.prisma.user.update({ where: { id: ids.max }, data: { name: "Maximilian Muster" } });
    // Tom fixes a typo; the interface sends the mention it got.
    const fixed = await edit("tom", created.id, "@Max Muster bitte prüfen", [ids.max]).expect(200);
    expect(fixed.body.mentions).toEqual([{ id: ids.max, name: "Max Muster" }]);
  });

  it("is not refused because a mentioned person lost access in the meantime", async () => {
    const created = await comment("tom", "@Max Muster bitte prüfn", [ids.max]);
    await share([{ userId: ids.tom, role: "EDIT" }]);
    const fixed = await edit("tom", created.id, "@Max Muster bitte prüfen", [ids.max]).expect(200);
    expect(fixed.body.mentions).toEqual([{ id: ids.max, name: "Max Muster" }]);
    // Mentioning him anew, in another comment, is refused.
    await post(t.app, `/api/tasks/${taskId}/comments`)
      .set("Cookie", cookies.tom)
      .send({ body: "@Max Muster nochmal", mentionIds: [ids.max] })
      .expect(400);
  });

  it("drops an old mention whose name left the text, and checks new ones", async () => {
    const created = await comment("tom", "@Max Muster bitte prüfen", [ids.max]);
    const without = await edit("tom", created.id, "Bitte prüfen", [ids.max]).expect(200);
    expect(without.body.mentions).toEqual([]);
    const refused = await edit("tom", created.id, "@Fremd Muster bitte", [ids.fremd]).expect(400);
    expect(refused.body).toMatchObject({ code: "MENTION_WITHOUT_ACCESS" });
    const added = await edit("tom", created.id, "@Anna Muster bitte", [ids.anna]).expect(200);
    expect(added.body.mentions).toEqual([{ id: ids.anna, name: "Anna Muster" }]);
  });
});

describe("only what is still in the trash is deleted for good (review: race with restore)", () => {
  it("leaves a task alone that was restored a moment before the delete", async () => {
    await upload("anna", "Vertrag.pdf").expect(201);
    await del(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies.anna).expect(204);
    // Restore wins the race: the task is live again when the delete runs.
    await post(t.app, `/api/tasks/${taskId}/restore`).set("Cookie", cookies.tom).expect(200);
    const service = t.app.get(TrashService);
    // eslint-disable-next-line @typescript-eslint/dot-notation -- reaches the private step between "found in the trash" and "deleted", where the race happens
    const destroyed = await service["destroy"](
      taskId,
      { deletedAt: { not: null } },
      { kind: "TASK_PURGED" },
    );
    expect(destroyed).toBe(false);
    await get(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies.anna).expect(200);
    expect(await readdir(dir)).toHaveLength(1);
  });
});

describe("the archive holds done tasks only, also under concurrent changes (review)", () => {
  it("is guarded by the database", async () => {
    await change("anna", { done: true, archived: true }).expect(200);
    // An open task in the archive cannot be written, whoever tries.
    await expect(
      t.prisma.task.update({ where: { id: taskId }, data: { done: false } }),
    ).rejects.toThrow(/tasks_archived_only_done/);
    const row = await t.prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    expect(row.done).toBe(true);
  });

  it("does not touch the archive in a request about something else", async () => {
    await change("anna", { done: true, archived: true }).expect(200);
    const renamed = await change("tom", { title: "Router getauscht" }).expect(200);
    expect(renamed.body.archivedAt).toEqual(expect.any(String));
    const reopened = await change("tom", { done: false }).expect(200);
    expect(reopened.body).toMatchObject({ done: false, archivedAt: null });
    // An open task stays out of the archive whatever else is changed.
    const open = await change("tom", { title: "Router tauschen" }).expect(200);
    expect(open.body.archivedAt).toBeNull();
  });
});

describe("a background job that fails leaves a trace (review: silent failures)", () => {
  it("logs the failure and still runs the next time", async () => {
    const app = await createTestApp();
    const queue = app.app.get(QueueService);
    let runs = 0;
    queue.every({
      name: "test-failing",
      cron: "0 3 1 1 *",
      expireInSeconds: 60,
      run: () => {
        runs += 1;
        return runs === 1 ? Promise.reject(new Error("Platte voll")) : Promise.resolve();
      },
    });
    const logged = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    try {
      await queue.start({ pollingIntervalSeconds: 0.5 });
      const until = async (condition: () => boolean) => {
        const end = Date.now() + 15_000;
        while (!condition()) {
          if (Date.now() > end) throw new Error("Timed out waiting for the queue");
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      };
      await queue.trigger("test-failing");
      await until(() => runs === 1);
      await until(() =>
        logged.mock.calls.some(([message]) =>
          String(message).includes('Job "test-failing" failed: Platte voll'),
        ),
      );
      await until(() => {
        void queue.trigger("test-failing");
        return runs === 2;
      });
    } finally {
      logged.mockRestore();
      await app.close();
    }
  }, 60_000);
});

describe("every route needs a session (review: seven routes had no such test)", () => {
  it("answers 401 without a cookie", async () => {
    const withItem = await post(t.app, `/api/tasks/${taskId}/subtasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Schritt" })
      .expect(201);
    const subtaskId = (withItem.body as TaskDetails).subtasks[0]?.id ?? "";
    const label = await post(t.app, "/api/labels")
      .set("Cookie", cookies.anna)
      .send({ name: "Wartung", color: "blau" })
      .expect(201);

    await patch(t.app, `/api/tasks/${taskId}`).send({ title: "x" }).expect(401);
    await post(t.app, `/api/tasks/${taskId}/subtasks`).send({ title: "x" }).expect(401);
    await del(t.app, `/api/subtasks/${subtaskId}`).expect(401);
    await get(t.app, "/api/labels").expect(401);
    await patch(t.app, `/api/labels/${label.body.id}`).send({ name: "x" }).expect(401);
    await del(t.app, `/api/labels/${label.body.id}`).expect(401);
    await post(t.app, `/api/tasks/${taskId}/links`)
      .send({ url: "https://example.com/" })
      .expect(401);
    // Nothing changed.
    expect((await get(t.app, "/api/labels").set("Cookie", cookies.anna).expect(200)).body).toEqual([
      { id: label.body.id, name: "Wartung", color: "blau" },
    ]);
  });
});

describe("input limits hold exactly (review: five limits were untested)", () => {
  it("accepts the longest description and refuses one character more", async () => {
    await change("anna", { description: "x".repeat(20_000) }).expect(200);
    await change("anna", { description: "x".repeat(20_001) }).expect(400);
  });

  it("accepts the longest checklist title and refuses one character more", async () => {
    const add = (title: string) =>
      post(t.app, `/api/tasks/${taskId}/subtasks`).set("Cookie", cookies.anna).send({ title });
    await add("x".repeat(300)).expect(201);
    await add("x".repeat(301)).expect(400);
  });

  it("accepts the longest label name and refuses one character more", async () => {
    const add = (name: string) =>
      post(t.app, "/api/labels").set("Cookie", cookies.anna).send({ name, color: "blau" });
    await add("x".repeat(40)).expect(201);
    await add("y".repeat(41)).expect(400);
  });

  it("accepts the longest link address and title and refuses one character more", async () => {
    const add = (link: object) =>
      post(t.app, `/api/tasks/${taskId}/links`).set("Cookie", cookies.anna).send(link);
    const base = "https://example.com/";
    await add({ url: base + "a".repeat(2000 - base.length), title: "t".repeat(200) }).expect(201);
    await add({ url: base + "a".repeat(2001 - base.length) }).expect(400);
    await add({ url: base, title: "t".repeat(201) }).expect(400);
  });

  it("accepts lists of fifty ids and refuses fifty-one", async () => {
    const fifty = Array.from(
      { length: 50 },
      (_, index) => `018f0000-0000-7000-8000-${String(index).padStart(12, "0")}`,
    );
    const oneMore = [...fifty, "018f0000-0000-7000-8000-999999999999"];
    // Fifty unknown ids pass the size check and fail on their content; fifty-one fail on size.
    expect((await change("anna", { labelIds: fifty }).expect(400)).body).toMatchObject({
      code: "UNKNOWN_LABEL",
    });
    expect((await change("anna", { labelIds: oneMore }).expect(400)).body.code).toBeUndefined();
    expect((await change("anna", { assigneeIds: fifty }).expect(400)).body).toMatchObject({
      code: "ASSIGNEE_WITHOUT_ACCESS",
    });
    expect((await change("anna", { assigneeIds: oneMore }).expect(400)).body.code).toBeUndefined();
    const mention = (mentionIds: string[]) =>
      post(t.app, `/api/tasks/${taskId}/comments`)
        .set("Cookie", cookies.anna)
        .send({ body: "Hallo", mentionIds });
    expect((await mention(fifty).expect(400)).body).toMatchObject({
      code: "MENTION_WITHOUT_ACCESS",
    });
    expect((await mention(oneMore).expect(400)).body.code).toBeUndefined();
  });
});
