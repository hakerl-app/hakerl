import { readdir, rm } from "node:fs/promises";
import { Readable } from "node:stream";

import type { AttachmentInfo, TaskDetails } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AttachmentsStorage, TooLargeError } from "../src/attachments/attachments.storage.js";
import { createTestApp, del, get, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Attachments (A10) inherit the rights of their task (spec 4.1).
// Cast: Anna owns the project, Max reads, Tom edits, Fremd has no access, Chef is the admin.

const PNG = Buffer.concat([
  Buffer.from("89504e470d0a1a0a", "hex"),
  Buffer.from("not a real picture"),
]);
const PDF = Buffer.from("%PDF-1.7 Angebot");
const MB = 1024 * 1024;

let t: TestApp;
let dir: string;
type Who = "anna" | "max" | "tom" | "fremd" | "chef";
const cookies = {} as Record<Who, string>;
let projectId: string;
let taskId: string;

beforeAll(async () => {
  // A small limit keeps the "too large" tests fast. The app reads it once at start.
  process.env["ATTACHMENT_MAX_MB"] = "1";
  t = await createTestApp();
  delete process.env["ATTACHMENT_MAX_MB"];
  dir = process.env["ATTACHMENTS_DIR"] ?? "";
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const name of await readdir(dir)) await rm(`${dir}/${name}`);
  const ids = {} as Record<Who, string>;
  for (const who of ["anna", "max", "tom", "fremd", "chef"] as const) {
    ids[who] = (
      await t.createUser({ email: `${who}@example.com`, role: who === "chef" ? "ADMIN" : "MEMBER" })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  const project = await post(t.app, "/api/projects")
    .set("Cookie", cookies.anna)
    .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
    .expect(201);
  projectId = project.body.id;
  await put(t.app, `/api/projects/${projectId}/shares`)
    .set("Cookie", cookies.anna)
    .send({
      users: [
        { userId: ids.max, role: "READ" },
        { userId: ids.tom, role: "EDIT" },
      ],
    })
    .expect(200);
  const task = await post(t.app, `/api/projects/${projectId}/tasks`)
    .set("Cookie", cookies.anna)
    .send({ title: "Router tauschen" })
    .expect(201);
  taskId = task.body.id;
});

afterAll(async () => {
  await t.close();
});

function upload(who: Who | null, name: string, content: Buffer, task = taskId) {
  const request = post(t.app, `/api/tasks/${task}/attachments`)
    .query({ name })
    .set("Content-Type", "application/octet-stream");
  if (who) void request.set("Cookie", cookies[who]);
  return request.send(content);
}

async function uploaded(who: Who, name: string, content: Buffer): Promise<AttachmentInfo> {
  const response = await upload(who, name, content).expect(201);
  const attachment = (response.body as TaskDetails).attachments.at(-1);
  if (!attachment) throw new Error("The answer holds no attachment");
  return attachment;
}

const storedFiles = () => readdir(dir);

describe("uploading and reading files (A10)", () => {
  it("stores a picture and sends it to everybody who may read the task", async () => {
    const attachment = await uploaded("tom", "Rack vorne.PNG", PNG);
    expect(attachment).toMatchObject({
      kind: "FILE",
      name: "Rack vorne.PNG",
      url: null,
      contentType: "image/png",
      size: PNG.length,
      image: true,
      creator: { name: "tom" },
    });
    // The file on disk has a random name, not the one from the user.
    expect(await storedFiles()).toHaveLength(1);
    expect((await storedFiles())[0]).toMatch(/^[0-9a-f-]{36}$/);

    const file = await get(t.app, `/api/attachments/${attachment.id}/file`)
      .set("Cookie", cookies.max)
      .responseType("blob")
      .expect(200);
    expect(Buffer.compare(file.body as Buffer, PNG)).toBe(0);
    expect(file.headers).toMatchObject({
      "content-type": "image/png",
      "content-length": String(PNG.length),
      "content-disposition": `inline; filename="Rack vorne.PNG"; filename*=UTF-8''Rack%20vorne.PNG`,
      "cache-control": "private, no-store",
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
    });

    const board = await get(t.app, `/api/projects/${projectId}/board`)
      .set("Cookie", cookies.max)
      .expect(200);
    expect(board.body.tasks[0]).toMatchObject({ attachmentCount: 1 });
  });

  it("offers everything but pictures as a download", async () => {
    const attachment = await uploaded("anna", "Angebot März.pdf", PDF);
    expect(attachment).toMatchObject({ contentType: "application/pdf", image: false });
    const file = await get(t.app, `/api/attachments/${attachment.id}/file`)
      .set("Cookie", cookies.anna)
      .responseType("blob")
      .expect(200);
    expect(file.headers["content-disposition"]).toBe(
      `attachment; filename="Angebot M_rz.pdf"; filename*=UTF-8''Angebot%20M%C3%A4rz.pdf`,
    );
    // Quotes and other special characters cannot break out of the header.
    const odd = await uploaded("anna", `a"b'c(1)*.txt`, Buffer.from("x"));
    const oddFile = await get(t.app, `/api/attachments/${odd.id}/file`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(oddFile.headers["content-disposition"]).toBe(
      `attachment; filename="a_b'c(1)*.txt"; filename*=UTF-8''a%22b%27c%281%29%2A.txt`,
    );
    expect(file.headers["content-type"]).toBe("application/pdf");
  });

  it("keeps only the file name, never a path from the user", async () => {
    const attachment = await uploaded("anna", "../../etc/passwd.txt", Buffer.from("x"));
    expect(attachment.name).toBe("passwd.txt");
    const windows = await uploaded("anna", "C:\\Users\\anna\\Notiz.txt", Buffer.from("x"));
    expect(windows.name).toBe("Notiz.txt");
  });

  it("tells the limits to signed-in users", async () => {
    const limits = await get(t.app, "/api/attachments/limits")
      .set("Cookie", cookies.max)
      .expect(200);
    expect(limits.body.maxBytes).toBe(MB);
    expect(limits.body.extensions).toEqual(expect.arrayContaining(["pdf", "png", "docx", "zip"]));
    expect(limits.body.extensions).not.toEqual(expect.arrayContaining(["html"]));
    expect(limits.body.extensions).not.toEqual(expect.arrayContaining(["svg"]));
    expect(limits.body.extensions).not.toEqual(expect.arrayContaining(["exe"]));
    await get(t.app, "/api/attachments/limits").expect(401);
  });
});

describe("size and type limits (A10)", () => {
  it("refuses a file above the limit and keeps nothing of it", async () => {
    const response = await upload("anna", "gross.zip", Buffer.alloc(MB + 1, 1)).expect(413);
    expect(response.body).toMatchObject({ code: "FILE_TOO_LARGE", maxBytes: MB });
    expect(await storedFiles()).toEqual([]);
    // Exactly the limit is fine.
    await upload("anna", "genau.zip", Buffer.alloc(MB, 1)).expect(201);
  });

  it("stops a stream that grows beyond the limit, whatever length was announced", async () => {
    const storage = t.app.get(AttachmentsStorage);
    const endless = Readable.from(
      (function* () {
        for (;;) yield Buffer.alloc(64 * 1024, 1);
      })(),
    );
    await expect(storage.receive(endless, MB)).rejects.toBeInstanceOf(TooLargeError);
    expect(await storedFiles()).toEqual([]);
    endless.destroy();
  });

  it.each(["setup.exe", "seite.html", "logo.svg", "skript.js", "ohne-endung", ".bashrc"])(
    "refuses the file type of %s",
    async (name) => {
      const response = await upload("anna", name, Buffer.from("x")).expect(415);
      expect(response.body).toMatchObject({ code: "FILE_TYPE_NOT_ALLOWED" });
      expect(await storedFiles()).toEqual([]);
    },
  );

  it("refuses a picture whose content is something else", async () => {
    const response = await upload(
      "anna",
      "harmlos.png",
      Buffer.from("<script>alert(1)</script>"),
    ).expect(415);
    expect(response.body).toMatchObject({ code: "FILE_TYPE_NOT_ALLOWED" });
    await upload("anna", "foto.jpg", Buffer.from("ffd8ffe000104a464946", "hex")).expect(201);
    await upload("anna", "bild.gif", Buffer.from("GIF89a....")).expect(201);
    await upload("anna", "bild.webp", Buffer.from("RIFF\u0001\u0001\u0001\u0001WEBPVP8 ")).expect(
      201,
    );
    expect(await storedFiles()).toHaveLength(3);
  });

  it("refuses an empty file and a missing name", async () => {
    const empty = await upload("anna", "leer.txt", Buffer.alloc(0)).expect(400);
    expect(empty.body).toMatchObject({ code: "FILE_EMPTY" });
    const unnamed = await upload("anna", "", Buffer.from("x")).expect(400);
    expect(unnamed.body).toMatchObject({ code: "INVALID_INPUT" });
    expect(await storedFiles()).toEqual([]);
  });
});

describe("rights (A10, SPEC 4.1)", () => {
  it("lets a reader see files but not add or remove them", async () => {
    const attachment = await uploaded("tom", "Plan.pdf", PDF);
    const refused = await upload("max", "Notiz.txt", Buffer.from("x")).expect(403);
    expect(refused.body).toMatchObject({ code: "FORBIDDEN" });
    await del(t.app, `/api/attachments/${attachment.id}`).set("Cookie", cookies.max).expect(403);
    await post(t.app, `/api/tasks/${taskId}/links`)
      .set("Cookie", cookies.max)
      .send({ url: "https://example.com/" })
      .expect(403);
    expect(await storedFiles()).toHaveLength(1);
  });

  it.each(["fremd", "chef"] as const)(
    "hides the files of a private project from %s",
    async (who) => {
      const attachment = await uploaded("anna", "Vertrag.pdf", PDF);
      await get(t.app, `/api/attachments/${attachment.id}/file`)
        .set("Cookie", cookies[who])
        .expect(404);
      await upload(who, "Notiz.txt", Buffer.from("x")).expect(404);
      await post(t.app, `/api/tasks/${taskId}/links`)
        .set("Cookie", cookies[who])
        .send({ url: "https://example.com/" })
        .expect(404);
      await del(t.app, `/api/attachments/${attachment.id}`).set("Cookie", cookies[who]).expect(404);
      // Nothing of the refused upload was written.
      expect(await storedFiles()).toHaveLength(1);
    },
  );

  it("needs a session and the CSRF header", async () => {
    const attachment = await uploaded("anna", "Vertrag.pdf", PDF);
    await get(t.app, `/api/attachments/${attachment.id}/file`).expect(401);
    await upload(null, "Notiz.txt", Buffer.from("x")).expect(401);
    await del(t.app, `/api/attachments/${attachment.id}`).expect(401);
    const { default: request } = await import("supertest");
    const csrf = await request(t.app.getHttpServer())
      .post(`/api/tasks/${taskId}/attachments`)
      .query({ name: "Notiz.txt" })
      .set("Cookie", cookies.anna)
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.from("x"))
      .expect(403);
    expect(csrf.body).toMatchObject({ code: "CSRF_REJECTED" });
    expect(await storedFiles()).toHaveLength(1);
  });

  it("does not send files of a task in the trash", async () => {
    const attachment = await uploaded("anna", "Vertrag.pdf", PDF);
    await del(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies.anna).expect(204);
    await get(t.app, `/api/attachments/${attachment.id}/file`)
      .set("Cookie", cookies.anna)
      .expect(404);
    // The file itself stays: the task can still be restored.
    expect(await storedFiles()).toHaveLength(1);
  });
});

describe("links and removing (A10)", () => {
  it("adds web links with or without a title", async () => {
    const titled = await post(t.app, `/api/tasks/${taskId}/links`)
      .set("Cookie", cookies.tom)
      .send({ url: " https://wiki.example.com/router?id=7 ", title: "Anleitung im Wiki" })
      .expect(201);
    expect((titled.body as TaskDetails).attachments).toMatchObject([
      {
        kind: "LINK",
        name: "Anleitung im Wiki",
        url: "https://wiki.example.com/router?id=7",
        contentType: null,
        size: null,
        image: false,
      },
    ]);
    const plain = await post(t.app, `/api/tasks/${taskId}/links`)
      .set("Cookie", cookies.tom)
      .send({ url: "http://intranet.example.com/" })
      .expect(201);
    const link = (plain.body as TaskDetails).attachments.at(-1);
    expect(link).toMatchObject({ name: "http://intranet.example.com/" });
    expect((plain.body as TaskDetails).attachmentCount).toBe(2);
    // A link has no file.
    await get(t.app, `/api/attachments/${link?.id ?? ""}/file`)
      .set("Cookie", cookies.tom)
      .expect(404);
  });

  it.each(["javascript:alert(1)", "data:text/html,x", "ftp://example.com/x", "kein link", ""])(
    "refuses the address %j",
    async (url) => {
      await post(t.app, `/api/tasks/${taskId}/links`)
        .set("Cookie", cookies.anna)
        .send({ url })
        .expect(400);
      expect(await t.prisma.attachment.count()).toBe(0);
    },
  );

  it("removes a file from the task and from the disk", async () => {
    const keep = await uploaded("anna", "bleibt.pdf", PDF);
    const gone = await uploaded("anna", "weg.pdf", PDF);
    expect(await storedFiles()).toHaveLength(2);
    const response = await del(t.app, `/api/attachments/${gone.id}`)
      .set("Cookie", cookies.tom)
      .expect(200);
    expect((response.body as TaskDetails).attachments.map((a) => a.id)).toEqual([keep.id]);
    expect(await storedFiles()).toHaveLength(1);
    await get(t.app, `/api/attachments/${gone.id}/file`).set("Cookie", cookies.anna).expect(404);
    await del(t.app, `/api/attachments/${gone.id}`).set("Cookie", cookies.anna).expect(404);
  });
});
