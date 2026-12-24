import type { NotificationSettings, TeamsChannelInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { SendFailure, TeamsSender } from "../src/channels/senders.js";
import { TEAMS_OVERDUE_JOB, TeamsOutbox } from "../src/channels/teams-outbox.js";
import { QueueService } from "../src/queue/queue.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The Teams channel of a project (D10): the owner sets the address of a Teams workflow, and
// new, done and overdue tasks go there as one card per project. A fake takes the place of
// Teams and records every card.

const APP_SECRET = "test-geheimnis-0123456789abcdef0123456789abcdef";
const WEBHOOK =
  "https://prod-12.westeurope.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?sig=geheim1234";
const PLAIN_WEBHOOK = WEBHOOK.replace(":443", "");

class FakeTeams extends TeamsSender {
  readonly posted: { url: string; card: Record<string, unknown> }[] = [];
  failure: Error | null = null;
  post(url: string, card: object): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    this.posted.push({ url, card: card as Record<string, unknown> });
    return Promise.resolve();
  }
}

let t: TestApp;
const teams = new FakeTeams();
let outbox: TeamsOutbox;
type Who = "anna" | "max" | "lena" | "fremd";
const cookies = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let projectId: string;

beforeAll(async () => {
  process.env["APP_SECRET"] = APP_SECRET;
  t = await createTestApp((builder) => builder.overrideProvider(TeamsSender).useValue(teams));
  outbox = t.app.get(TeamsOutbox);
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  teams.posted.length = 0;
  teams.failure = null;
  for (const who of ["anna", "max", "lena", "fremd"] as const) {
    ids[who] = (
      await t.createUser({
        email: `${who}@example.com`,
        name: `${who.slice(0, 1).toUpperCase()}${who.slice(1)}`,
      })
    ).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
  await t.prisma.systemSetting.create({
    data: { key: "app", value: { publicUrl: "https://hakerl.example.at" } },
  });
  projectId = (
    await post(t.app, "/api/projects")
      .set("Cookie", cookies.anna)
      .send({ name: "Kunden-Onboarding", visibility: "PRIVATE" })
      .expect(201)
  ).body.id as string;
  await put(t.app, `/api/projects/${projectId}/shares`)
    .set("Cookie", cookies.anna)
    .send({
      users: [
        { userId: ids.max, role: "EDIT" },
        { userId: ids.lena, role: "READ" },
      ],
    })
    .expect(200);
});

afterAll(async () => {
  await t.close();
  delete process.env["APP_SECRET"];
});

const setUp = () =>
  put(t.app, `/api/projects/${projectId}/teams`)
    .set("Cookie", cookies.anna)
    .send({ url: WEBHOOK })
    .expect(200);
const task = async (title: string, extra: object = {}, who: Who = "max") =>
  (
    await post(t.app, `/api/projects/${projectId}/tasks`)
      .set("Cookie", cookies[who])
      .send({ title, ...extra })
      .expect(201)
  ).body.id as string;
/** The lines of the cards, as Teams would show them. */
const lines = () =>
  teams.posted.map((entry) =>
    (
      (entry.card["attachments"] as { content: { body: { text: string }[] } }[])[0]?.content.body ??
      []
    ).map((block) => block.text),
  );

describe("setting up the channel (D10)", () => {
  it("is for the owner; the address never comes back, only its last four characters", async () => {
    const info = (await setUp()).body as TeamsChannelInfo;
    expect(info).toMatchObject({ configured: true, hint: "1234" });
    expect(info.setAt).not.toBeNull();
    expect(JSON.stringify(info)).not.toContain("geheim");
    // Max may edit: he sees that there is one, not the address.
    const seen = await get(t.app, `/api/projects/${projectId}/teams`).set("Cookie", cookies.max);
    expect(seen.status).toBe(200);
    expect(JSON.stringify(seen.body)).not.toContain("logic.azure");
    const row = await t.prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    expect(row.teamsWebhookSealed).not.toContain("logic.azure");
    await del(t.app, `/api/projects/${projectId}/teams`).set("Cookie", cookies.anna).expect(200);
    expect(
      (await get(t.app, `/api/projects/${projectId}/teams`).set("Cookie", cookies.anna)).body,
    ).toEqual({ configured: false, hint: null, setAt: null });
  });

  it("refuses everybody else", async () => {
    await put(t.app, `/api/projects/${projectId}/teams`)
      .set("Cookie", cookies.max)
      .send({ url: WEBHOOK })
      .expect(403);
    await get(t.app, `/api/projects/${projectId}/teams`).set("Cookie", cookies.lena).expect(403);
    await get(t.app, `/api/projects/${projectId}/teams`).set("Cookie", cookies.fremd).expect(404);
    await put(t.app, `/api/projects/${projectId}/teams`)
      .set("Cookie", cookies.fremd)
      .send({ url: WEBHOOK })
      .expect(404);
    await post(t.app, `/api/projects/${projectId}/teams/test`)
      .set("Cookie", cookies.max)
      .expect(403);
    await get(t.app, `/api/projects/${projectId}/teams`).expect(401);
    await put(t.app, `/api/projects/${projectId}/teams`).send({ url: WEBHOOK }).expect(401);
    const { default: request } = await import("supertest");
    await request(t.app.getHttpServer())
      .put(`/api/projects/${projectId}/teams`)
      .set("Cookie", cookies.anna)
      .send({ url: WEBHOOK })
      .expect(403);
  });

  it("takes only the address of a Teams workflow", async () => {
    for (const url of [
      PLAIN_WEBHOOK.replace("https:", "http:"),
      "https://boese.example/workflows/abc",
      "https://prod-12.westeurope.logic.azure.com:8443/workflows/abc",
      "https://firma.webhook.office.com/webhookb2/abc",
      "https://logic.azure.com.boese.example/x",
      "kein-link",
    ]) {
      await put(t.app, `/api/projects/${projectId}/teams`)
        .set("Cookie", cookies.anna)
        .send({ url })
        .expect(400);
    }
    await put(t.app, `/api/projects/${projectId}/teams`)
      .set("Cookie", cookies.anna)
      .send({ url: "https://default123.environment.api.powerplatform.com/powerautomate/x" })
      .expect(200);
  });

  it("has no channel for the inbox", async () => {
    const inbox = (await get(t.app, "/api/inbox").set("Cookie", cookies.anna).expect(200)).body as {
      id: string;
    };
    const refused = await put(t.app, `/api/projects/${inbox.id}/teams`)
      .set("Cookie", cookies.anna)
      .send({ url: WEBHOOK })
      .expect(400);
    expect(refused.body.code).toBe("INBOX_FIXED");
  });

  it("sends a test message to the channel, at most five a minute", async () => {
    await post(t.app, `/api/projects/${projectId}/teams/test`)
      .set("Cookie", cookies.anna)
      .expect(409);
    await setUp();
    await post(t.app, `/api/projects/${projectId}/teams/test`)
      .set("Cookie", cookies.anna)
      .expect(200);
    expect(teams.posted).toHaveLength(1);
    expect(teams.posted[0]?.url).toBe(
      PLAIN_WEBHOOK.replace(
        "prod-12.westeurope.logic.azure.com",
        "prod-12.westeurope.logic.azure.com:443",
      ),
    );
    teams.failure = new SendFailure("teams 400", true);
    const failed = await post(t.app, `/api/projects/${projectId}/teams/test`)
      .set("Cookie", cookies.anna)
      .expect(502);
    expect(failed.body).toMatchObject({ code: "TEAMS_TEST_FAILED", reason: "teams 400" });
  });
});

describe("corners found by the review of phase 9 (D10)", () => {
  /** The address the button of each card leads to. */
  const links = () =>
    teams.posted.map(
      (entry) =>
        (entry.card["attachments"] as { content: { actions?: { url: string }[] } }[])[0]?.content
          .actions?.[0]?.url ?? null,
    );

  it("shows how the address ends and since when to the owner only", async () => {
    await setUp();
    const seen = (
      await get(t.app, `/api/projects/${projectId}/teams`).set("Cookie", cookies.max).expect(200)
    ).body as TeamsChannelInfo;
    expect(seen).toEqual({ configured: true, hint: null, setAt: null });
  });

  it("leads a single report to the task that is reported, not to one left out", async () => {
    await setUp();
    const trashed = await task("Gleich weg");
    const kept = await task("Router tauschen");
    await del(t.app, `/api/tasks/${trashed}`).set("Cookie", cookies.max).expect(204);
    await outbox.run();
    expect(lines()).toEqual([["Kunden-Onboarding", "Neue Aufgabe: „Router tauschen“ · von Max"]]);
    expect(await t.prisma.teamsMessage.count({ where: { state: "SKIPPED" } })).toBe(1);
    expect(links()).toEqual([`https://hakerl.example.at/tasks/${kept}`]);
  });

  it("finds a task with a time that is overdue a day earlier on the owner's clocks, once", async () => {
    await setUp();
    await t.prisma.user.update({
      where: { id: ids.anna },
      data: { timezone: "America/New_York" },
    });
    // Due on 15 January at 00:30 in Vienna: in New York still the 14th, at 18:30.
    await task("Früh fällig", { due: { date: "2030-01-15", time: "00:30" } });
    await outbox.run();
    teams.posted.length = 0;
    // 07:00 on the 15th in New York.
    expect(await outbox.findOverdue(new Date("2030-01-15T12:00:00.000Z"))).toBe(1);
    // Anna moves to Vienna: the same due date is not reported again.
    await t.prisma.user.update({ where: { id: ids.anna }, data: { timezone: "Europe/Vienna" } });
    expect(await outbox.findOverdue(new Date("2030-01-16T06:00:00.000Z"))).toBe(0);
  });
});

describe("the reports of a project (D10)", () => {
  it("reports a new task with title, due date and who made it, never its description", async () => {
    await setUp();
    await task("Router tauschen", {
      description: "Geheime Beschreibung",
      due: { date: "2030-01-15", time: null },
    });
    expect(await outbox.run()).toBe(1);
    const [card] = teams.posted;
    expect(card?.card["type"]).toBe("message");
    const attachment = (card?.card["attachments"] as Record<string, unknown>[])[0];
    expect(attachment?.["contentType"]).toBe("application/vnd.microsoft.card.adaptive");
    expect(lines()).toEqual([
      ["Kunden-Onboarding", "Neue Aufgabe: „Router tauschen“ · fällig 15.01.2030 · von Max"],
    ]);
    expect(JSON.stringify(card?.card)).not.toContain("Geheime Beschreibung");
    expect(JSON.stringify(card?.card)).toContain("https://hakerl.example.at/tasks/");
  });

  it("reports a task done", async () => {
    const id = await task("Router tauschen");
    await setUp();
    await patch(t.app, `/api/tasks/${id}`)
      .set("Cookie", cookies.max)
      .send({ done: true })
      .expect(200);
    await outbox.run();
    expect(lines()).toEqual([["Kunden-Onboarding", "Erledigt: „Router tauschen“ · von Max"]]);
  });

  it("puts twelve new tasks into one card with „und 2 weitere“", async () => {
    await setUp();
    for (let index = 1; index <= 12; index++) await task(`Aufgabe ${String(index)}`);
    await outbox.run();
    expect(teams.posted).toHaveLength(1);
    const [only] = lines();
    expect(only).toHaveLength(12);
    expect(only?.at(-1)).toBe("und 2 weitere");
  });

  it("reports nothing with the owner's switch off, for an archived project, or a task in the trash", async () => {
    await setUp();
    await put(t.app, "/api/notifications/settings")
      .set("Cookie", cookies.anna)
      .send({ types: { TASK_CREATED: { teams: false } } })
      .expect(200);
    await task("Leise");
    await put(t.app, "/api/notifications/settings")
      .set("Cookie", cookies.anna)
      .send({ types: { TASK_CREATED: { teams: true } } })
      .expect(200);
    const trashed = await task("Gleich weg");
    await del(t.app, `/api/tasks/${trashed}`).set("Cookie", cookies.max).expect(204);
    await outbox.run();
    expect(teams.posted).toEqual([]);

    await post(t.app, `/api/projects/${projectId}/archive`).set("Cookie", cookies.anna).expect(200);
    expect(await t.prisma.teamsMessage.count({ where: { state: "PENDING" } })).toBe(0);
  });

  it("does not report the next task of a series", async () => {
    await setUp();
    const id = await task("Wöchentlich", { due: { date: "2030-01-15", time: null } });
    await patch(t.app, `/api/tasks/${id}`)
      .set("Cookie", cookies.max)
      .send({ recurrence: { unit: "WEEK", interval: 1, mode: "SCHEDULE", weekdays: [2] } })
      .expect(200);
    await outbox.run();
    teams.posted.length = 0;
    await patch(t.app, `/api/tasks/${id}`)
      .set("Cookie", cookies.max)
      .send({ done: true })
      .expect(200);
    await outbox.run();
    // Done is reported; the new task of the series is not.
    expect(lines()).toEqual([["Kunden-Onboarding", "Erledigt: „Wöchentlich“ · von Max"]]);
  });

  it("reports an overdue task once per due date, from 07:00 on the owner's clocks", async () => {
    await setUp();
    await task("Überfällig", { due: { date: "2030-01-14", time: null } });
    await outbox.run();
    teams.posted.length = 0;
    // 06:00 in Vienna: not yet.
    expect(await outbox.findOverdue(new Date("2030-01-15T05:00:00.000Z"))).toBe(0);
    expect(await outbox.findOverdue(new Date("2030-01-15T06:00:00.000Z"))).toBe(1);
    expect(await outbox.findOverdue(new Date("2030-01-15T09:00:00.000Z"))).toBe(0);
    expect(await outbox.findOverdue(new Date("2030-01-16T09:00:00.000Z"))).toBe(0);
    await outbox.run();
    expect(lines()).toEqual([
      ["Kunden-Onboarding", "Überfällig: „Überfällig“ · fällig seit 14.01.2030"],
    ]);
    expect(t.app.get(QueueService).jobNames).toContain(TEAMS_OVERDUE_JOB);
  });

  it("tries again after a 500, and gives up at once on another 4xx", async () => {
    await setUp();
    await task("Router tauschen");
    teams.failure = new SendFailure("teams 500");
    await outbox.run();
    expect(
      await t.prisma.teamsMessage.findMany({ select: { state: true, attempts: true } }),
    ).toEqual([{ state: "PENDING", attempts: 1 }]);
    teams.failure = new SendFailure("teams 404", true);
    await outbox.run(new Date(Date.now() + 2 * 60_000));
    expect(await t.prisma.teamsMessage.findMany({ select: { state: true } })).toEqual([
      { state: "FAILED" },
    ]);
  });

  it("names the own projects with a channel in the settings", async () => {
    await setUp();
    const anna = (await get(t.app, "/api/notifications/settings").set("Cookie", cookies.anna))
      .body as NotificationSettings;
    expect(anna.teamsProjects).toEqual([{ id: projectId, name: "Kunden-Onboarding" }]);
    const max = (await get(t.app, "/api/notifications/settings").set("Cookie", cookies.max))
      .body as NotificationSettings;
    expect(max.teamsProjects).toEqual([]);
  });
});
