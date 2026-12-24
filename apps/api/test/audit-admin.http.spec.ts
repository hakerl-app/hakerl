import type {
  AuditEntry,
  AuditEventKind,
  AuditPage,
  UserWithTemporaryPassword,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { TrashService } from "../src/trash/trash.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The audit log (I5), part 2: administration, projects and settings. Each change writes one
// entry with who, whom and which project, and field names or switches as details; never a
// title, a password, a key or an address of a channel.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const AI_KEY = "sk-ant-api03-nur-ein-testschluessel-9f3a";
const TEAMS_URL =
  "https://prod-12.westeurope.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?sig=geheim1234";
const MAIL = {
  host: "mail.example.at",
  port: 587,
  security: "STARTTLS",
  user: "hakerl@example.at",
  password: "ein-geheimes-passwort-1234",
  fromName: "Hakerl",
  fromAddress: "hakerl@example.at",
};

let t: TestApp;
let admin: string;
let adminId: string;
let member: string;
let memberId: string;
let otherId: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  adminId = (await t.createUser({ email: "admin@example.com", name: "Anna Kern", role: "ADMIN" }))
    .id;
  memberId = (await t.createUser({ email: "max@example.com", name: "Max Steiner" })).id;
  otherId = (await t.createUser({ email: "tom@example.com", name: "Tom Berger" })).id;
  admin = await t.login("admin@example.com");
  member = await t.login("max@example.com");
});

afterAll(async () => {
  await put(t.app, "/api/auth/policy")
    .set("Cookie", admin)
    .send({ twoFactorRequired: false })
    .catch(() => undefined);
  await t.close();
  delete process.env["APP_SECRET"];
});

/** The newest entry of a kind. */
const last = async (kind: AuditEventKind): Promise<AuditEntry | undefined> =>
  ((await get(t.app, `/api/audit?kind=${kind}`).set("Cookie", admin).expect(200)).body as AuditPage)
    .entries[0];
const stored = async () => JSON.stringify(await t.prisma.auditEvent.findMany());
const project = async (cookie: string, name: string, visibility = "PRIVATE") =>
  (await post(t.app, "/api/projects").set("Cookie", cookie).send({ name, visibility }).expect(201))
    .body.id as string;

describe("the audit log of the administration (I5)", () => {
  it("records accounts made, changed, blocked, unblocked and given a new password", async () => {
    const made = (
      await post(t.app, "/api/users")
        .set("Cookie", admin)
        .send({ email: "neu@example.com", name: "Neue Person" })
        .expect(201)
    ).body as UserWithTemporaryPassword;
    expect(await last("USER_CREATED")).toMatchObject({
      actor: { id: adminId },
      target: { id: made.user.id },
      details: { role: "MEMBER" },
    });
    await patch(t.app, `/api/users/${memberId}`)
      .set("Cookie", admin)
      .send({ name: "Max Steiner-Huber", role: "ADMIN" })
      .expect(200);
    expect(await last("USER_CHANGED")).toMatchObject({
      actor: { id: adminId },
      target: { id: memberId },
      details: { fields: ["name", "role"], role: "ADMIN" },
    });
    await patch(t.app, `/api/users/${otherId}`).set("Cookie", admin).send({ disabled: true });
    expect(await last("USER_BLOCKED")).toMatchObject({ target: { id: otherId } });
    await patch(t.app, `/api/users/${otherId}`).set("Cookie", admin).send({ disabled: false });
    expect(await last("USER_UNBLOCKED")).toMatchObject({ target: { id: otherId } });
    const reset = (
      await post(t.app, `/api/users/${otherId}/reset-password`).set("Cookie", admin).expect(200)
    ).body as UserWithTemporaryPassword;
    expect(await last("PASSWORD_RESET")).toMatchObject({
      actor: { id: adminId },
      target: { id: otherId },
    });
    const all = await stored();
    expect(all).not.toContain(made.temporaryPassword);
    expect(all).not.toContain(reset.temporaryPassword);
    expect(all).not.toContain("Steiner-Huber");
  });

  it("records the rule of the second factor and a reset by an admin", async () => {
    await put(t.app, "/api/auth/policy")
      .set("Cookie", admin)
      .send({ twoFactorRequired: true })
      .expect(200);
    // While the rule holds, the admin has to set up a second factor first: back to voluntary.
    await put(t.app, "/api/auth/policy")
      .set("Cookie", admin)
      .send({ twoFactorRequired: false })
      .expect(200);
    const rules = (
      (await get(t.app, "/api/audit?kind=TWO_FACTOR_POLICY").set("Cookie", admin).expect(200))
        .body as AuditPage
    ).entries.map((entry) => entry.details["required"]);
    expect(rules).toEqual([false, true]);
    expect(await last("TWO_FACTOR_POLICY")).toMatchObject({ actor: { id: adminId } });
    await del(t.app, `/api/users/${memberId}/two-factor`).set("Cookie", admin).expect(204);
    expect(await last("TWO_FACTOR_RESET")).toMatchObject({
      actor: { id: adminId },
      target: { id: memberId },
    });
  });

  it("records teams made, changed and deleted, with ids only", async () => {
    const team = (
      await post(t.app, "/api/teams")
        .set("Cookie", admin)
        .send({ name: "Vertrieb", memberIds: [memberId] })
        .expect(201)
    ).body as { id: string };
    expect(await last("TEAM_CREATED")).toMatchObject({
      actor: { id: adminId },
      details: { teamId: team.id, memberIds: [memberId] },
    });
    await patch(t.app, `/api/teams/${team.id}`)
      .set("Cookie", admin)
      .send({ name: "Verkauf", memberIds: [memberId, otherId] })
      .expect(200);
    const changed = await last("TEAM_CHANGED");
    expect(changed?.details["fields"]).toEqual(["name", "members"]);
    expect([...((changed?.details["memberIds"] as string[] | undefined) ?? [])].sort()).toEqual(
      [memberId, otherId].sort(),
    );
    await del(t.app, `/api/teams/${team.id}`).set("Cookie", admin).expect(204);
    expect(await last("TEAM_DELETED")).toMatchObject({ details: { teamId: team.id } });
    expect(await stored()).not.toContain("Vertrieb");
  });
});

describe("the audit log of projects (I5)", () => {
  it("records visibility, shares, owner, archive and the AI switch, without names", async () => {
    const id = await project(member, "Kundengeheimnis");
    await patch(t.app, `/api/projects/${id}`)
      .set("Cookie", member)
      .send({ visibility: "TEAM" })
      .expect(200);
    expect(await last("PROJECT_VISIBILITY")).toMatchObject({
      actor: { id: memberId },
      project: { id },
      details: { visibility: "TEAM" },
    });
    await put(t.app, `/api/projects/${id}/shares`)
      .set("Cookie", member)
      .send({ users: [{ userId: otherId, role: "EDIT" }], teams: [] })
      .expect(200);
    expect(await last("PROJECT_SHARES")).toMatchObject({
      details: { users: [`${otherId}:EDIT`], teams: [] },
    });
    await put(t.app, `/api/projects/${id}/ai`)
      .set("Cookie", member)
      .send({ enabled: false })
      .expect(200);
    expect(await last("PROJECT_AI")).toMatchObject({ details: { enabled: false } });
    await post(t.app, `/api/projects/${id}/archive`).set("Cookie", member).expect(200);
    expect(await last("PROJECT_ARCHIVED")).toMatchObject({ actor: { id: memberId } });
    await post(t.app, `/api/projects/${id}/restore`).set("Cookie", member).expect(200);
    expect(await last("PROJECT_UNARCHIVED")).toMatchObject({ actor: { id: memberId } });
    await post(t.app, `/api/projects/${id}/owner`)
      .set("Cookie", member)
      .send({ userId: otherId })
      .expect(200);
    expect(await last("PROJECT_OWNER")).toMatchObject({
      actor: { id: memberId },
      target: { id: otherId },
      details: { from: memberId },
    });
    // A team project: the admin may read it, and so its name is shown, read when shown; the
    // log itself keeps the id only.
    expect((await last("PROJECT_OWNER"))?.project).toEqual({ id, name: "Kundengeheimnis" });
    expect(await stored()).not.toContain("Kundengeheimnis");
  });

  it("records the hand-over of a blocked owner's project by an admin", async () => {
    const id = await project(member, "Verlassen");
    await patch(t.app, `/api/users/${memberId}`).set("Cookie", admin).send({ disabled: true });
    await post(t.app, `/api/admin/projects/${id}/owner`)
      .set("Cookie", admin)
      .send({ userId: otherId })
      .expect(200);
    expect(await last("PROJECT_OWNER")).toMatchObject({
      actor: { id: adminId },
      target: { id: otherId },
      details: { from: memberId, byAdmin: true },
    });
  });

  it("records the Teams channel without its address", async () => {
    const id = await project(member, "Mit Kanal");
    await put(t.app, `/api/projects/${id}/teams`)
      .set("Cookie", member)
      .send({ url: TEAMS_URL })
      .expect(200);
    expect(await last("TEAMS_CHANNEL")).toMatchObject({ details: { set: true } });
    await del(t.app, `/api/projects/${id}/teams`).set("Cookie", member).expect(200);
    expect(await last("TEAMS_CHANNEL")).toMatchObject({ details: { set: false } });
    const all = await stored();
    expect(all).not.toContain("logic.azure.com");
    expect(all).not.toContain("geheim1234");
  });

  it("records a task deleted for good, by hand and after 30 days, without its title", async () => {
    const id = await project(member, "Papierkorb");
    const make = async (title: string) =>
      (
        await post(t.app, `/api/projects/${id}/tasks`)
          .set("Cookie", member)
          .send({ title })
          .expect(201)
      ).body.id as string;
    const byHand = await make("Vertrauliche Aufgabe");
    const old = await make("Alte Aufgabe");
    for (const taskId of [byHand, old]) {
      await del(t.app, `/api/tasks/${taskId}`).set("Cookie", member).expect(204);
    }
    await del(t.app, `/api/trash/tasks/${byHand}`).set("Cookie", member).expect(204);
    expect(await last("TASK_PURGED")).toMatchObject({
      actor: { id: memberId },
      project: { id },
      details: { taskId: byHand },
    });
    await t.prisma.task.update({
      where: { id: old },
      data: { deletedAt: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000) },
    });
    await t.app.get(TrashService).purgeExpired();
    expect(await last("TASK_PURGED")).toMatchObject({
      actor: null,
      details: { taskId: old, expired: true },
    });
    const all = await stored();
    expect(all).not.toContain("Vertrauliche Aufgabe");
    expect(all).not.toContain("Alte Aufgabe");
  });

  it("records an export: who, which project, which form", async () => {
    const id = await project(member, "Zum Mitnehmen");
    await get(t.app, `/api/projects/${id}/export?format=csv`).set("Cookie", member).expect(200);
    expect(await last("EXPORT_DOWNLOADED")).toMatchObject({
      actor: { id: memberId },
      project: { id },
      details: { format: "csv", scope: "project" },
    });
    await get(t.app, "/api/export?format=json").set("Cookie", member).expect(200);
    expect(await last("EXPORT_DOWNLOADED")).toMatchObject({
      project: null,
      details: { format: "json", scope: "all" },
    });
  });
});

describe("the audit log of settings (I5)", () => {
  it("records AI settings and the key, never the key", async () => {
    await put(t.app, "/api/ai/settings/key")
      .set("Cookie", admin)
      .send({ apiKey: AI_KEY })
      .expect(200);
    expect(await last("AI_KEY_SET")).toMatchObject({ actor: { id: adminId } });
    await put(t.app, "/api/ai/settings")
      .set("Cookie", admin)
      .send({ enabled: true, dailyLimit: 12 })
      .expect(200);
    expect(await last("AI_SETTINGS")).toMatchObject({
      details: { fields: ["enabled", "dailyLimit"], enabled: true },
    });
    await del(t.app, "/api/ai/settings/key").set("Cookie", admin).expect(200);
    expect(await last("AI_KEY_REMOVED")).toMatchObject({ actor: { id: adminId } });
    const all = await stored();
    expect(all).not.toContain(AI_KEY);
    expect(all).not.toContain(AI_KEY.slice(-4));
  });

  it("records system settings by area, never the mail password", async () => {
    await put(t.app, "/api/system/app")
      .set("Cookie", admin)
      .send({ publicUrl: "https://hakerl.example.at" })
      .expect(200);
    expect(await last("SYSTEM_SETTINGS")).toMatchObject({ details: { area: "app" } });
    await put(t.app, "/api/system/mail").set("Cookie", admin).send(MAIL).expect(200);
    expect(await last("SYSTEM_SETTINGS")).toMatchObject({ details: { area: "mail" } });
    await del(t.app, "/api/system/mail").set("Cookie", admin).expect(200);
    expect(await last("SYSTEM_SETTINGS")).toMatchObject({
      details: { area: "mail", removed: true },
    });
    const all = await stored();
    expect(all).not.toContain(MAIL.password);
    expect(all).not.toContain("mail.example.at");
  });

  it("records a deleted label by its id", async () => {
    const label = (
      await post(t.app, "/api/labels")
        .set("Cookie", member)
        .send({ name: "Dringend", color: "rot" })
        .expect(201)
    ).body as { id: string };
    await del(t.app, `/api/labels/${label.id}`).set("Cookie", admin).expect(204);
    expect(await last("LABEL_DELETED")).toMatchObject({
      actor: { id: adminId },
      details: { labelId: label.id },
    });
  });
});
