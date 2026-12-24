import {
  addDays,
  API_TOKEN_PREFIX,
  type CalendarFeedState,
  type CreatedCalendarFeed,
  dateInZone,
} from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { hashSessionToken, newSessionToken } from "../src/auth/session-cookie.js";
import { CalendarService } from "../src/calendar/calendar.service.js";
import { createTestApp, del, get, patch, post, put, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// The calendar subscription (F4, spec 4.14): a secret address per user, managed with
// a session; the feed behind it needs no sign-in and shows the open tasks with a due date in
// the projects the user sees right now.

let t: TestApp;
let anna: string;
let admin: string;
let fremd: string;
let annaId: string;
const projects = {} as Record<"own" | "team" | "foreign", string>;

const TODAY = dateInZone(new Date(), "Europe/Vienna");
const inDays = (days: number) => addDays(TODAY, days);
const FILE = /\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/;

beforeAll(async () => {
  t = await createTestApp();
});

beforeEach(async () => {
  await resetDatabase(t.prisma);
  annaId = (await t.createUser({ email: "anna@example.com", name: "Anna Kern" })).id;
  await t.createUser({ email: "fremd@example.com", name: "Fremde Person" });
  await t.createUser({ email: "chef@example.com", name: "Chef", role: "ADMIN" });
  anna = await t.login("anna@example.com");
  fremd = await t.login("fremd@example.com");
  admin = await t.login("chef@example.com");
  const create = async (cookie: string, name: string, visibility: "PRIVATE" | "TEAM") =>
    (
      await post(t.app, "/api/projects")
        .set("Cookie", cookie)
        .send({ name, visibility })
        .expect(201)
    ).body.id as string;
  projects.own = await create(anna, "Kunden-Onboarding", "PRIVATE");
  projects.team = await create(admin, "Intern", "TEAM");
  projects.foreign = await create(fremd, "Geheim", "PRIVATE");
  await put(t.app, "/api/auth/policy")
    .set("Cookie", admin)
    .send({ twoFactorRequired: false })
    .expect(200);
});

afterAll(async () => {
  await t.close();
});

async function task(cookie: string, project: string, title: string, extra: object = {}) {
  return (
    await post(t.app, `/api/projects/${project}/tasks`)
      .set("Cookie", cookie)
      .send({ title, ...extra })
      .expect(201)
  ).body.id as string;
}
const due = (date: string, time: string | null = null) => ({ due: { date, time } });

async function subscribe(cookie = anna, scope: "VISIBLE" | "ASSIGNED" = "VISIBLE") {
  const made = (
    await post(t.app, "/api/calendar/feed").set("Cookie", cookie).send({ scope }).expect(201)
  ).body as CreatedCalendarFeed;
  expect(made.url).toMatch(FILE);
  return new URL(made.url).pathname;
}
const fetchFeed = (path: string) => get(t.app, path);
/** The titles of the events in a feed, in its order. */
const summaries = (text: string) =>
  text
    .replaceAll("\r\n ", "")
    .split("\r\n")
    .filter((line) => line.startsWith("SUMMARY:"))
    .map((line) => line.slice("SUMMARY:".length));

describe("the calendar address (F4)", () => {
  it("is made with a session, shown once and kept only as a hash", async () => {
    const before = (await get(t.app, "/api/calendar/feed").set("Cookie", anna).expect(200))
      .body as CalendarFeedState;
    expect(before).toEqual({ feed: null });
    const path = await subscribe();
    const secret = path.slice("/api/calendar/".length, -".ics".length);
    const stored = await t.prisma.calendarFeed.findUniqueOrThrow({ where: { userId: annaId } });
    expect(stored.secretHash).toBe(hashSessionToken(secret));
    expect(JSON.stringify(stored)).not.toContain(secret);
    const state = (await get(t.app, "/api/calendar/feed").set("Cookie", anna).expect(200))
      .body as CalendarFeedState;
    expect(state.feed).toMatchObject({ scope: "VISIBLE", lastFetchedAt: null });
    expect(JSON.stringify(state)).not.toContain(secret);
    // Somebody else has no subscription of their own.
    expect((await get(t.app, "/api/calendar/feed").set("Cookie", fremd)).body).toEqual({
      feed: null,
    });
  });

  it("is managed only with a session, never with an access token or without sign-in", async () => {
    await get(t.app, "/api/calendar/feed").expect(401);
    await post(t.app, "/api/calendar/feed").send({ scope: "VISIBLE" }).expect(401);
    const secret = `${API_TOKEN_PREFIX}${newSessionToken()}`;
    await t.prisma.apiToken.create({
      data: {
        userId: annaId,
        name: "Skript",
        tokenHash: hashSessionToken(secret),
        hint: secret.slice(-4),
        readOnly: false,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    for (const call of [
      get(t.app, "/api/calendar/feed"),
      post(t.app, "/api/calendar/feed").send({ scope: "VISIBLE" }),
      patch(t.app, "/api/calendar/feed").send({ scope: "ASSIGNED" }),
      del(t.app, "/api/calendar/feed"),
    ]) {
      const response = await call.set("Authorization", `Bearer ${secret}`);
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: "TOKEN_NOT_ALLOWED" });
    }
    await post(t.app, "/api/calendar/feed")
      .set("Cookie", anna)
      .send({ scope: "EVERYTHING" })
      .expect(400);
  });

  it("is replaced by a new one and ends when deleted; both go to the audit log", async () => {
    const first = await subscribe();
    await fetchFeed(first).expect(200);
    const second = await subscribe();
    expect(second).not.toBe(first);
    await fetchFeed(first).expect(404);
    await fetchFeed(second).expect(200);
    expect(await t.prisma.calendarFeed.count()).toBe(1);

    await del(t.app, "/api/calendar/feed").set("Cookie", anna).expect(204);
    await fetchFeed(second).expect(404);
    await del(t.app, "/api/calendar/feed").set("Cookie", anna).expect(404);
    await patch(t.app, "/api/calendar/feed")
      .set("Cookie", anna)
      .send({ scope: "ASSIGNED" })
      .expect(404);
    const events = await t.prisma.auditEvent.findMany({
      where: { kind: { in: ["CALENDAR_FEED_CREATED", "CALENDAR_FEED_DELETED"] } },
      orderBy: { createdAt: "asc" },
    });
    expect(events.map((event) => [event.kind, event.details])).toEqual([
      ["CALENDAR_FEED_CREATED", { scope: "VISIBLE", renewed: false }],
      ["CALENDAR_FEED_CREATED", { scope: "VISIBLE", renewed: true }],
      ["CALENDAR_FEED_DELETED", null],
    ]);
    expect(events.every((event) => event.actorId === annaId)).toBe(true);
  });

  it("ends where all sessions end: block, new password, second factor", async () => {
    const path = await subscribe();
    // A sign-out alone does not end it.
    await post(t.app, "/api/auth/logout").set("Cookie", anna).expect(204);
    await fetchFeed(path).expect(200);
    anna = await t.login("anna@example.com");

    await patch(t.app, `/api/users/${annaId}`)
      .set("Cookie", admin)
      .send({ disabled: true })
      .expect(200);
    await fetchFeed(path).expect(404);
    expect(await t.prisma.calendarFeed.count()).toBe(0);
    await patch(t.app, `/api/users/${annaId}`)
      .set("Cookie", admin)
      .send({ disabled: false })
      .expect(200);

    anna = await t.login("anna@example.com");
    const again = await subscribe();
    await post(t.app, "/api/auth/password")
      .set("Cookie", anna)
      .send({ currentPassword: "ein-langes-passwort", newPassword: "ein-anderes-passwort" })
      .expect(200);
    await fetchFeed(again).expect(404);
    expect(await t.prisma.calendarFeed.count()).toBe(0);
  });
});

describe("the calendar feed (F4)", () => {
  it("shows the open tasks due from 90 days back to a year ahead, in the projects the user sees", async () => {
    await task(anna, projects.own, "In zehn Tagen", due(inDays(10)));
    await task(anna, projects.own, "Vor zehn Tagen", due(inDays(-10)));
    await task(anna, projects.own, "Mit Uhrzeit", due(inDays(3), "09:30"));
    await task(anna, projects.own, "Ohne Fälligkeit");
    await task(anna, projects.own, "Zu weit voraus", due(inDays(400)));
    await task(anna, projects.own, "Zu lange her", due(inDays(-100)));
    const done = await task(anna, projects.own, "Erledigt", due(inDays(2)));
    await patch(t.app, `/api/tasks/${done}`).set("Cookie", anna).send({ done: true }).expect(200);
    const trashed = await task(anna, projects.own, "Im Papierkorb", due(inDays(2)));
    await del(t.app, `/api/tasks/${trashed}`).set("Cookie", anna).expect(204);
    await task(admin, projects.team, "Im Team", due(inDays(5)));
    await task(fremd, projects.foreign, "Fremd und geheim", due(inDays(5)));
    await task(fremd, projects.foreign, "Fremd mit hartem Termin", { deadline: inDays(5) });
    const described = await task(anna, projects.own, "Mit Beschreibung", {
      ...due(inDays(6)),
      description: "Vertraulicher Text",
    });

    const response = await fetchFeed(await subscribe()).expect(200);
    expect(response.headers["content-type"]).toBe("text/calendar; charset=utf-8");
    expect(response.headers["cache-control"]).toBe("private, no-cache");
    const text = response.text;
    expect(text.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(summaries(text)).toEqual([
      "Vor zehn Tagen",
      "Mit Uhrzeit",
      "Im Team",
      "Mit Beschreibung",
      "In zehn Tagen",
    ]);
    expect(text).not.toContain("Vertraulicher Text");
    // Each event links to its task in the app.
    expect(text.replaceAll("\r\n ", "")).toMatch(
      new RegExp(`URL:http://[^\\r]+/tasks/${described}`),
    );
    // A task with a time of day is a timed event; one without is a whole day.
    expect(text).toMatch(/DTSTART:\d{8}T\d{6}Z/);
    expect(text).toContain(`DTSTART;VALUE=DATE:${inDays(10).replaceAll("-", "")}`);
  });

  it("drops what the user no longer sees, archived projects included", async () => {
    await task(admin, projects.team, "Im Team", due(inDays(5)));
    await task(anna, projects.own, "Eigenes", due(inDays(5)));
    const path = await subscribe();
    expect(summaries((await fetchFeed(path)).text)).toEqual(["Im Team", "Eigenes"]);
    await post(t.app, `/api/projects/${projects.own}/archive`).set("Cookie", anna).expect(200);
    await patch(t.app, `/api/projects/${projects.team}`)
      .set("Cookie", admin)
      .send({ visibility: "PRIVATE" })
      .expect(200);
    expect(summaries((await fetchFeed(path)).text)).toEqual([]);
    // An empty feed is still a calendar.
    expect((await fetchFeed(path)).text).toContain("END:VCALENDAR\r\n");
  });

  it("shows only the user's own tasks with the scope „mir zugewiesen“, at the same address", async () => {
    await task(anna, projects.own, "Mir", { ...due(inDays(4)), assigneeIds: [annaId] });
    await task(anna, projects.own, "Niemandem", due(inDays(4)));
    const path = await subscribe();
    expect(summaries((await fetchFeed(path)).text)).toEqual(["Mir", "Niemandem"]);
    await patch(t.app, "/api/calendar/feed")
      .set("Cookie", anna)
      .send({ scope: "ASSIGNED" })
      .expect(200);
    expect(summaries((await fetchFeed(path)).text)).toEqual(["Mir"]);
  });

  it("answers 404 for unknown addresses and for accounts that may not sign in now", async () => {
    await fetchFeed(`/api/calendar/${newSessionToken()}.ics`).expect(404);
    await fetchFeed("/api/calendar/kurz.ics").expect(404);
    const path = await subscribe();
    await fetchFeed(path.replace(/\.ics$/, ".txt")).expect(404);
    await t.prisma.user.update({ where: { id: annaId }, data: { mustChangePassword: true } });
    await fetchFeed(path).expect(404);
    await t.prisma.user.update({ where: { id: annaId }, data: { mustChangePassword: false } });
    await put(t.app, "/api/auth/policy")
      .set("Cookie", admin)
      .send({ twoFactorRequired: true })
      .expect(200);
    await fetchFeed(path).expect(404);
    await put(t.app, "/api/auth/policy")
      .set("Cookie", admin)
      .send({ twoFactorRequired: false })
      .expect(200);
    await fetchFeed(path).expect(200);
  });

  it("notes when it was last fetched, and counts at most 60 fetches a minute", async () => {
    const path = await subscribe();
    await fetchFeed(path).expect(200);
    const state = (await get(t.app, "/api/calendar/feed").set("Cookie", anna))
      .body as CalendarFeedState;
    expect(state.feed?.lastFetchedAt).not.toBe(null);

    const calendar = t.app.get(CalendarService);
    const minute = Date.UTC(2026, 10, 30, 9, 0);
    for (let n = 0; n < 60; n++) expect(calendar.allow("feed", minute + n)).toBe(true);
    expect(calendar.allow("feed", minute + 59_999)).toBe(false);
    expect(calendar.allow("other", minute + 59_999)).toBe(true);
    expect(calendar.allow("feed", minute + 60_000)).toBe(true);
  });
});
