import type { ApprovalInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestApp, del, get, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Approvals (D13, spec 4.24). Cast: Anna owns the project, Max reads, Tom edits,
// Fremd has no access.

let t: TestApp;
type Who = "anna" | "max" | "tom" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;
let taskId: string;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  for (const who of ["anna", "max", "tom", "fremd"] as const) {
    ids[who] = (
      await t.createUser({ email: `${who}@example.com`, name: `${who} Muster`, role: "MEMBER" })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  projectId = (
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
      .expect(201)
  ).body.id;
  await share([
    { userId: ids.max, role: "READ" },
    { userId: ids.tom, role: "EDIT" },
  ]);
  taskId = (
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies.anna)
      .send({ title: "Angebot senden" })
      .expect(201)
  ).body.id;
});

afterAll(async () => {
  await t.close();
});

const share = (users: { userId: string; role: "READ" | "EDIT" }[]) =>
  put(t.app, `/api/projects/${projectId}/shares`)
    .set("Cookie", cookies.anna)
    .send({ users })
    .expect(200);

const ask = (who: Who, deciderId: string, question = "") =>
  post(t.app, `/api/tasks/${taskId}/approvals`)
    .set("Cookie", cookies[who])
    .send({ deciderId, question });
const decide = (who: Who, id: string, body: object) =>
  post(t.app, `/api/approvals/${id}/decision`).set("Cookie", cookies[who]).send(body);
const withdraw = (who: Who, id: string) =>
  post(t.app, `/api/approvals/${id}/withdraw`).set("Cookie", cookies[who]);
const waiting = async (who: Who) =>
  (await get(t.app, "/api/approvals/waiting").set("Cookie", cookies[who]).expect(200)).body;
const signOf = async () =>
  (await get(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies.anna).expect(200)).body.approval;
const bell = async (who: Who): Promise<string[]> =>
  (await get(t.app, "/api/notifications").set("Cookie", cookies[who]).expect(200)).body.map(
    (entry: { type: string }) => entry.type,
  );

async function open(question = ""): Promise<string> {
  const answer = await ask("anna", ids.max, question).expect(201);
  return (answer.body as ApprovalInfo[])[0]?.id ?? "";
}

describe("approvals", () => {
  it("asks a reader, who approves once and for all", async () => {
    const id = await open("Passt der Preis?");
    expect(await signOf()).toBe("PENDING");
    expect(await waiting("max")).toEqual([
      expect.objectContaining({
        id,
        taskId,
        title: "Angebot senden",
        question: "Passt der Preis?",
      }),
    ]);
    expect(await waiting("tom")).toEqual([]);
    expect(await bell("max")).toContain("APPROVAL_ASKED");

    const answer = await decide("max", id, { decision: "GRANTED" }).expect(200);
    expect(answer.body).toEqual([
      expect.objectContaining({ id, state: "GRANTED", canDecide: false, canWithdraw: false }),
    ]);
    expect(await signOf()).toBe("GRANTED");
    expect(await waiting("max")).toEqual([]);
    expect(await bell("anna")).toEqual(["APPROVAL_GRANTED"]);

    const again = await decide("max", id, { decision: "REFUSED", remark: "Doch nicht" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("APPROVAL_CLOSED");
  });

  it("needs a reason for a no, and tells who asked", async () => {
    const id = await open();
    await decide("max", id, { decision: "REFUSED", remark: "  " }).expect(400);
    await decide("max", id, { decision: "REFUSED", remark: "Zu teuer" }).expect(200);
    expect(await signOf()).toBe("REFUSED");
    expect(await bell("anna")).toEqual(["APPROVAL_REFUSED"]);
  });

  it("allows one open request per task, and a new one after the decision", async () => {
    const id = await open();
    const second = await ask("tom", ids.anna);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("APPROVAL_OPEN");
    await decide("max", id, { decision: "GRANTED" }).expect(200);
    const list = (await ask("tom", ids.anna).expect(201)).body as ApprovalInfo[];
    expect(list.map((approval) => approval.state)).toEqual(["PENDING", "GRANTED"]);
    expect(await signOf()).toBe("PENDING");
  });

  it("asks only another person who can read the task", async () => {
    for (const person of [ids.anna, ids.fremd, projectId]) {
      const answer = await ask("anna", person);
      expect(answer.status).toBe(400);
      expect(answer.body.code).toBe("APPROVAL_PERSON");
    }
    await ask("anna", ids.max, "x".repeat(501)).expect(400);
  });

  it("keeps the rights: readers do not ask, others do not decide, strangers see nothing", async () => {
    await ask("max", ids.tom).expect(403);
    await ask("fremd", ids.max).expect(404);
    await get(t.app, `/api/tasks/${taskId}/approvals`).set("Cookie", cookies.fremd).expect(404);
    await get(t.app, `/api/tasks/${taskId}/approvals`).expect(401);
    const id = await open();
    await decide("tom", id, { decision: "GRANTED" }).expect(403);
    await decide("fremd", id, { decision: "GRANTED" }).expect(404);
    await withdraw("max", id).expect(403);
    await withdraw("fremd", id).expect(404);
    await get(t.app, "/api/approvals/waiting").expect(401);
  });

  it("is taken back by anybody who may edit, and then shows no sign", async () => {
    const id = await open();
    const answer = await withdraw("tom", id).expect(200);
    expect(answer.body[0]).toMatchObject({ state: "WITHDRAWN", closedAt: expect.any(String) });
    expect(await signOf()).toBeNull();
    expect(await waiting("max")).toEqual([]);
    expect((await decide("max", id, { decision: "GRANTED" })).status).toBe(409);
  });

  it("does not wait for somebody who lost access, or in the trash or an archived project", async () => {
    const id = await open();
    await share([{ userId: ids.tom, role: "EDIT" }]);
    expect(await waiting("max")).toEqual([]);
    await decide("max", id, { decision: "GRANTED" }).expect(404);
    await share([{ userId: ids.max, role: "READ" }]);
    expect(await waiting("max")).toHaveLength(1);

    await post(t.app, `/api/projects/${projectId}/archive`).set("Cookie", cookies.anna).expect(200);
    expect(await waiting("max")).toEqual([]);
    const frozen = await decide("max", id, { decision: "GRANTED" });
    expect(frozen.status).toBe(409);
    expect(frozen.body.code).toBe("PROJECT_ARCHIVED");
    await post(t.app, `/api/projects/${projectId}/restore`).set("Cookie", cookies.anna).expect(200);
    expect(await waiting("max")).toHaveLength(1);

    const trashed = await del(t.app, `/api/tasks/${taskId}`).set("Cookie", cookies.anna);
    expect(trashed.status).toBeLessThan(300);
    expect(await waiting("max")).toEqual([]);
  });

  it("stands in the history without its texts", async () => {
    const id = await open("Geheime Frage");
    await decide("max", id, { decision: "REFUSED", remark: "Geheimer Grund" }).expect(200);
    const history = await get(t.app, `/api/tasks/${taskId}/history`)
      .set("Cookie", cookies.anna)
      .expect(200);
    const kinds = history.body.entries.map((entry: { kind: string }) => entry.kind);
    expect(kinds.slice(0, 2)).toEqual(["APPROVAL_REFUSED", "APPROVAL_ASKED"]);
    expect(JSON.stringify(history.body)).not.toContain("Geheime");
  });

  it("lets one of two decisions at the same moment win", async () => {
    const id = await open();
    const answers = await Promise.all([
      decide("max", id, { decision: "GRANTED" }),
      withdraw("tom", id),
    ]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
  });
});
