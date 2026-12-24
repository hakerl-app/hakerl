import { readdir, rm } from "node:fs/promises";

import type {
  AttachmentInfo,
  BoardInfo,
  ExportFile,
  ProjectInfo,
  SearchResult,
  TaskDetails,
  TaskHistoryPage,
} from "@hakerl/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AttachmentsService } from "../src/attachments/attachments.service.js";
import { TrashService } from "../src/trash/trash.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";
import { jpeg, png, webp } from "./pictures.js";

// The cover of a card (C15, plan step 8): a picture among the attachments of
// a task, with a small copy the browser made. Set and taken off with "Bearbeiten", loaded with
// "Lesen". Cast: Anna owns a private board that Max reads and Tom edits; Fremd has no access;
// Chef is an admin.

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
  for (const name of await readdir(dir)) await rm(`${dir}/${name}`);
  for (const who of ["anna", "max", "tom", "fremd", "chef"] as const) {
    ids[who] = (
      await t.createUser({ email: `${who}@example.com`, role: who === "chef" ? "ADMIN" : "MEMBER" })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  projectId = (
    (
      await post(t.app, "/api/projects")
        .set("Cookie", cookies.anna)
        .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
        .expect(201)
    ).body as ProjectInfo
  ).id;
  await put(t.app, `/api/projects/${projectId}/shares`)
    .set("Cookie", cookies.anna)
    .send({
      users: [
        { userId: ids.max, role: "READ" },
        { userId: ids.tom, role: "EDIT" },
      ],
    })
    .expect(200);
  taskId = (
    (
      await post(t.app, `/api/projects/${projectId}/tasks`)
        .set("Cookie", cookies.anna)
        .send({ title: "Router tauschen", starred: true })
        .expect(201)
    ).body as TaskDetails
  ).id;
});

afterAll(async () => {
  await t.close();
});

async function upload(name: string, content: Buffer, task = taskId): Promise<AttachmentInfo> {
  const response = await post(t.app, `/api/tasks/${task}/attachments`)
    .query({ name })
    .set("Cookie", cookies.anna)
    .set("Content-Type", "application/octet-stream")
    .send(content)
    .expect(201);
  const found = (response.body as TaskDetails).attachments.find((entry) => entry.name === name);
  if (!found) throw new Error(`no attachment ${name}`);
  return found;
}
const setCover = (who: Who, id: string, bytes: Buffer, type = "image/webp") =>
  put(t.app, `/api/attachments/${id}/cover`)
    .set("Cookie", cookies[who])
    .set("Content-Type", type)
    .send(bytes);
const takeOff = (who: Who, id: string) =>
  del(t.app, `/api/attachments/${id}/cover`).set("Cookie", cookies[who]);
const loadCover = (who: Who, id: string) =>
  get(t.app, `/api/attachments/${id}/cover`).set("Cookie", cookies[who]);
async function task(who: Who = "anna", id = taskId): Promise<TaskDetails> {
  return (await get(t.app, `/api/tasks/${id}`).set("Cookie", cookies[who]).expect(200))
    .body as TaskDetails;
}
const files = async () => (await readdir(dir)).length;
const small = webp("VP8X", 640, 480);

describe("the cover of a card (C15)", () => {
  it("is set, changed and taken off; the small copy goes with it, and the history says so", async () => {
    const first = await upload("Foto.png", png(2000, 1500));
    const second = await upload("Plan.jpg", jpeg(1200, 800));
    expect(await files()).toBe(2);

    const set = (await setCover("tom", first.id, small).expect(200)).body as TaskDetails;
    expect(set.cover).toEqual({ id: first.id });
    expect(set.attachments.map((entry) => [entry.name, entry.cover])).toEqual([
      ["Foto.png", true],
      ["Plan.jpg", false],
    ]);
    expect(await files()).toBe(3);
    const loaded = await loadCover("max", first.id).buffer(true).expect(200);
    expect(loaded.headers["content-type"]).toBe("image/webp");
    expect(Buffer.compare(loaded.body as Buffer, small)).toBe(0);
    expect(loaded.headers).toMatchObject({
      "cache-control": "private, no-store",
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
    });
    expect(loaded.headers["content-disposition"]).toMatch(/^inline; filename="Foto.png"/);

    // Another picture: the first one loses the mark, its small copy goes.
    const changed = (
      await setCover("anna", second.id, jpeg(320, 200, 0xc2), "image/jpeg").expect(200)
    ).body as TaskDetails;
    expect(changed.cover).toEqual({ id: second.id });
    expect(await files()).toBe(3);
    await loadCover("anna", first.id).expect(404);
    expect((await loadCover("anna", second.id).expect(200)).headers["content-type"]).toBe(
      "image/jpeg",
    );

    const off = (await takeOff("anna", second.id).expect(200)).body as TaskDetails;
    expect(off.cover).toBeNull();
    expect(await files()).toBe(2);
    await loadCover("anna", second.id).expect(404);

    const history = (
      await get(t.app, `/api/tasks/${taskId}/history`).set("Cookie", cookies.anna).expect(200)
    ).body as TaskHistoryPage;
    expect(
      history.entries
        .filter((entry) => entry.field === "cover")
        .map((entry) => [entry.before, entry.after]),
    ).toEqual([
      // Anna's two changes within five minutes fold into one entry (A12).
      ["Foto.png", null],
      [null, "Foto.png"],
    ]);
  });

  it("is read with „Lesen“ and changed with „Bearbeiten“; a stranger finds nothing", async () => {
    const picture = await upload("Foto.png", png(800, 600));
    await setCover("max", picture.id, small).expect(403);
    await setCover("fremd", picture.id, small).expect(404);
    await put(t.app, `/api/attachments/${picture.id}/cover`)
      .set("Content-Type", "image/webp")
      .send(small)
      .expect(401);
    // Without the header against CSRF.
    await request(t.app.getHttpServer())
      .put(`/api/attachments/${picture.id}/cover`)
      .set("Cookie", cookies.anna)
      .set("Content-Type", "image/webp")
      .send(small)
      .expect(403);
    await setCover("tom", picture.id, small).expect(200);
    await loadCover("max", picture.id).expect(200);
    await loadCover("fremd", picture.id).expect(404);
    await get(t.app, `/api/attachments/${picture.id}/cover`).expect(401);
    await takeOff("max", picture.id).expect(403);
    await takeOff("fremd", picture.id).expect(404);
    await del(t.app, `/api/attachments/${picture.id}/cover`).expect(401);

    await post(t.app, `/api/projects/${projectId}/archive`).set("Cookie", cookies.anna).expect(200);
    expect((await setCover("anna", picture.id, small).expect(409)).body).toMatchObject({
      code: "PROJECT_ARCHIVED",
    });
    await takeOff("anna", picture.id).expect(409);
    // Reading stays.
    await loadCover("max", picture.id).expect(200);
  });

  it("takes only a PNG, JPEG or WebP among the files, and a small copy that is small", async () => {
    const link = (
      (
        await post(t.app, `/api/tasks/${taskId}/links`)
          .set("Cookie", cookies.anna)
          .send({ url: "https://example.com/bild.png" })
          .expect(201)
      ).body as TaskDetails
    ).attachments[0];
    const pdf = await upload("Angebot.pdf", Buffer.from("%PDF-1.7 Angebot"));
    const gif = await upload(
      "Lauf.gif",
      Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00", "latin1"),
    );
    const heic = await upload("Foto.heic", Buffer.from("....ftypheic"));
    for (const other of [link, pdf, gif, heic]) {
      expect((await setCover("anna", other?.id ?? "", small).expect(400)).body).toMatchObject({
        code: "NOT_A_COVER_IMAGE",
      });
    }

    const picture = await upload("Foto.png", png(4000, 3000));
    const big = Buffer.concat([small, Buffer.alloc(256 * 1024)]);
    expect((await setCover("anna", picture.id, big).expect(413)).body).toMatchObject({
      code: "FILE_TOO_LARGE",
    });
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>');
    await setCover("anna", picture.id, svg, "image/webp").expect(415);
    await setCover("anna", picture.id, Buffer.from("<html>x</html>"), "text/html").expect(415);
    for (const wide of [webp("VP8L", 641, 1), png(20_000, 20_000), jpeg(1, 641)]) {
      expect((await setCover("anna", picture.id, wide).expect(400)).body).toMatchObject({
        code: "COVER_TOO_LARGE",
      });
    }
    // Progressive JPEG (SOF2) and WebP with VP8X are fine.
    await setCover("anna", picture.id, jpeg(640, 640, 0xc2)).expect(200);
    await setCover("anna", picture.id, webp("VP8X", 10, 640)).expect(200);
    // Nothing refused left a file behind: the four files and one small copy.
    expect(await files()).toBe(5);
  });

  it("is sent with the type its bytes have, whatever the request claimed", async () => {
    const picture = await upload("Foto.png", png(800, 600));
    await setCover("anna", picture.id, png(64, 64), "image/jpeg").expect(200);
    expect((await loadCover("anna", picture.id).expect(200)).headers["content-type"]).toBe(
      "image/png",
    );
  });

  it("stays one per task when two are chosen at the same moment", async () => {
    const pictures = [await upload("Eins.png", png(10, 10)), await upload("Zwei.png", png(10, 10))];
    const answers = await Promise.all(
      pictures.map((picture) => setCover("anna", picture.id, webp("VP8X", 10, 10))),
    );
    for (const answer of answers) expect([200, 409]).toContain(answer.status);
    expect(await t.prisma.attachment.count({ where: { taskId, isCover: true } })).toBe(1);
    // The two pictures and exactly one small copy.
    expect(await files()).toBe(3);
  });

  it("is gone with its picture, with the task deleted for good, and with a deleted account", async () => {
    const picture = await upload("Foto.png", png(800, 600));
    await setCover("anna", picture.id, small).expect(200);
    await del(t.app, `/api/attachments/${picture.id}`).set("Cookie", cookies.anna).expect(200);
    expect(await files()).toBe(0);

    // The trash: deleting for good takes both files.
    const again = await upload("Foto.png", png(800, 600));
    await setCover("anna", again.id, small).expect(200);
    // The sweep keeps a small copy in use, also when it is old.
    expect(
      await t.app.get(AttachmentsService).sweepOrphans(new Date(Date.now() + 2 * 3600_000)),
    ).toBe(0);
    expect(await files()).toBe(2);
    await del(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies.anna).expect(204);
    await loadCover("anna", again.id).expect(404);
    await setCover("anna", again.id, small).expect(404);
    await t.prisma.task.update({
      where: { id: taskId },
      data: { deletedAt: new Date(Date.now() - 31 * 24 * 3600_000) },
    });
    expect(await t.app.get(TrashService).purgeExpired()).toBe(1);
    expect(await files()).toBe(0);

    // A deleted account: the files of its own projects go, small copies too.
    const own = (
      (
        await post(t.app, "/api/projects")
          .set("Cookie", cookies.tom)
          .send({ name: "Toms Liste", visibility: "PRIVATE" })
          .expect(201)
      ).body as ProjectInfo
    ).id;
    const toms = (
      (
        await post(t.app, `/api/projects/${own}/tasks`)
          .set("Cookie", cookies.tom)
          .send({ title: "Foto" })
          .expect(201)
      ).body as TaskDetails
    ).id;
    const photo = (
      (
        await post(t.app, `/api/tasks/${toms}/attachments`)
          .query({ name: "Foto.png" })
          .set("Cookie", cookies.tom)
          .set("Content-Type", "application/octet-stream")
          .send(png(800, 600))
          .expect(201)
      ).body as TaskDetails
    ).attachments[0];
    await setCover("tom", photo?.id ?? "", small).expect(200);
    expect(await files()).toBe(2);
    await patch(t.app, `/api/users/${ids.tom}`)
      .set("Cookie", cookies.chef)
      .send({ disabled: true })
      .expect(200);
    const tom = await t.prisma.user.findUniqueOrThrow({ where: { id: ids.tom } });
    await post(t.app, `/api/users/${ids.tom}/delete`)
      .set("Cookie", cookies.chef)
      .send({ name: tom.name })
      .expect(204);
    expect(await files()).toBe(0);
  });

  it("comes with the card on the board, in the views and in the search, and in the export", async () => {
    const picture = await upload("Foto.png", png(800, 600));
    await setCover("anna", picture.id, small).expect(200);
    const board = (
      await get(t.app, `/api/projects/${projectId}/board`).set("Cookie", cookies.max).expect(200)
    ).body as BoardInfo;
    expect(board.tasks.find((entry) => entry.id === taskId)?.cover).toEqual({ id: picture.id });
    const important = (
      await get(t.app, "/api/views/important").set("Cookie", cookies.anna).expect(200)
    ).body as { id: string; cover?: { id: string } | null }[];
    expect(important.find((entry) => entry.id === taskId)?.cover).toEqual({ id: picture.id });
    const found = (
      await get(t.app, "/api/search").query({ q: "Router" }).set("Cookie", cookies.max).expect(200)
    ).body as SearchResult;
    expect(found.tasks[0]?.task.cover).toEqual({ id: picture.id });
    const file = (
      await get(t.app, "/api/export?format=json").set("Cookie", cookies.anna).expect(200)
    ).body as ExportFile;
    const exported = file.projects.find((entry) => entry.name === "Kunden-Onboarding")?.tasks[0];
    expect(exported?.attachments).toEqual([
      { kind: "FILE", name: "Foto.png", url: null, size: expect.any(Number), cover: true },
    ]);
  });

  it("stays when the task moves to another project, and not with a copy", async () => {
    const picture = await upload("Foto.png", png(800, 600));
    await setCover("anna", picture.id, small).expect(200);
    const other = (
      (
        await post(t.app, "/api/projects")
          .set("Cookie", cookies.anna)
          .send({ name: "Woanders", visibility: "PRIVATE" })
          .expect(201)
      ).body as ProjectInfo
    ).id;
    const copy = (
      (
        await post(t.app, `/api/projects/${projectId}/copy`)
          .set("Cookie", cookies.anna)
          .send({ name: "Kopie" })
          .expect(201)
      ).body as ProjectInfo
    ).id;
    const copied = (
      await get(t.app, `/api/projects/${copy}/board`).set("Cookie", cookies.anna).expect(200)
    ).body as BoardInfo;
    expect(copied.tasks[0]?.cover).toBeNull();

    await post(t.app, "/api/tasks/bulk")
      .set("Cookie", cookies.anna)
      .send({ taskIds: [taskId], change: { kind: "move", projectId: other } })
      .expect(200);
    expect((await task()).cover).toEqual({ id: picture.id });
    expect((await task()).projectId).toBe(other);
  });
});
