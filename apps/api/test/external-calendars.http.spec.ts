import type { ExternalCalendarInfo, ExternalEventsInfo } from "@hakerl/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  CalendarFetcher,
  HttpCalendarFetcher,
  StubCalendarFetcher,
} from "../src/external-calendars/calendar-fetcher.js";
import { ExternalCalendarsService } from "../src/external-calendars/external-calendars.service.js";
import { createTestApp, del, get, patch, post, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// Calendars of other programs (F8, spec 4.26). "Now" is Thursday 26 November 2026,
// 11:00 in Vienna, where the service is asked directly.

const NOW = new Date("2026-11-26T10:00:00.000Z");
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const URL_A = "https://kalender.example.com/geheim-123/basic.ics";

let t: TestApp;
let service: ExternalCalendarsService;
let fetcher: StubCalendarFetcher;
const cookies: Record<string, string> = {};
const ids: Record<string, string> = {};

beforeAll(async () => {
  process.env["APP_SECRET"] = "test-secret-for-foreign-calendars-0123456789";
  fetcher = new StubCalendarFetcher();
  t = await createTestApp((builder) => builder.overrideProvider(CalendarFetcher).useValue(fetcher));
  service = t.app.get(ExternalCalendarsService);
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  fetcher.answers.clear();
  fetcher.asked.length = 0;
  for (const who of ["anna", "fremd"]) {
    ids[who] = (await t.createUser({ email: `${who}@example.com` })).id;
    cookies[who] = await t.login(`${who}@example.com`);
  }
});
afterAll(async () => {
  await t.close();
});

const file = (...events: string[][]) =>
  [
    "BEGIN:VCALENDAR",
    ...events.flatMap((lines, index) => [
      "BEGIN:VEVENT",
      `UID:${String(index)}`,
      ...lines,
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ].join("\r\n");
const who = (name: string, timezone = "Europe/Vienna") => ({ id: ids[name] ?? "", timezone });
const create = (name: string, body: object) =>
  post(t.app, "/api/external-calendars")
    .set("Cookie", cookies[name] ?? "")
    .send(body);
const lines = (info: ExternalEventsInfo) =>
  info.events.map((event) => [event.title, event.start, event.minutes]);

describe("adding a calendar (F8)", () => {
  it("reads it at once, shows the host and never the address", async () => {
    const response = await create("anna", {
      name: "Outlook",
      url: "webcal://kalender.example.com/geheim-123/basic.ics",
    }).expect(201);
    expect(response.body).toMatchObject({
      name: "Outlook",
      host: "kalender.example.com",
      problem: null,
    });
    expect(fetcher.asked).toEqual([URL_A]);
    const list = await get(t.app, "/api/external-calendars")
      .set("Cookie", cookies["anna"] ?? "")
      .expect(200);
    expect(list.body).toHaveLength(1);
    const stored = await t.prisma.externalCalendar.findFirstOrThrow();
    const exported = await get(t.app, "/api/me/data-export")
      .set("Cookie", cookies["anna"] ?? "")
      .expect(200);
    expect(exported.text).toContain("kalender.example.com");
    for (const text of [
      JSON.stringify(response.body),
      list.text,
      JSON.stringify(stored),
      exported.text,
    ]) {
      expect(text).not.toContain("geheim-123");
    }
  });

  it("stores nothing it cannot read, and says why", async () => {
    fetcher.answers.set("https://kalender.example.com/weg.ics", "refused");
    fetcher.answers.set("https://kalender.example.com/seite", "<html>Anmelden</html>");
    for (const [url, problem] of [
      ["https://kalender.example.com/weg.ics", "refused"],
      ["https://kalender.example.com/seite", "notCalendar"],
      ["https://anderswo.test/k.ics", "unreachable"],
    ]) {
      const response = await create("anna", { name: "K", url }).expect(422);
      expect(response.body).toMatchObject({ code: "CALENDAR_NOT_READ", problem });
    }
    expect(await t.prisma.externalCalendar.count()).toBe(0);
  });

  it.each([
    "http://kalender.example.com/a.ics",
    "https://127.0.0.1/a.ics",
    "https://192.168.1.10/a.ics",
    "https://[::1]/a.ics",
    "https://localhost/a.ics",
    "https://kalender.example.com:8443/a.ics",
    "https://user:pass@kalender.example.com/a.ics",
    "file:///etc/passwd",
    "nichts",
  ])("refuses %s", async (url) => {
    const response = await create("anna", { name: "K", url }).expect(422);
    expect(response.body.problem).toBe("notAllowed");
    expect(fetcher.asked).toEqual([]);
    // The real one refuses it as well, before any connection.
    await expect(new HttpCalendarFetcher().fetch(url)).rejects.toMatchObject({
      problem: "notAllowed",
    });
  });

  it("does not connect to a name that points into the own network", async () => {
    await expect(
      new HttpCalendarFetcher().fetch("https://localhost.localdomain/a.ics"),
    ).rejects.toMatchObject({
      problem: expect.stringMatching(/^(notAllowed|unreachable)$/) as string,
    });
  });

  it("holds at most five, and lets nobody add in a row without a pause", async () => {
    for (let index = 0; index < 5; index += 1) {
      await create("anna", { name: `K${String(index)}`, url: URL_A }).expect(201);
    }
    expect((await create("anna", { name: "K6", url: URL_A }).expect(409)).body.code).toBe(
      "TOO_MANY_CALENDARS",
    );
    await t.prisma.externalCalendar.deleteMany();
    expect((await create("anna", { name: "K7", url: URL_A }).expect(429)).body.code).toBe(
      "CHECK_RATE_LIMITED",
    );
    await create("fremd", { name: "Eigener", url: URL_A }).expect(201);
  });

  it("belongs to one person", async () => {
    const { body } = await create("anna", { name: "Meiner", url: URL_A }).expect(201);
    const path = `/api/external-calendars/${(body as ExternalCalendarInfo).id}`;
    const strange = cookies["fremd"] ?? "";
    expect(
      (await get(t.app, "/api/external-calendars").set("Cookie", strange).expect(200)).body,
    ).toEqual([]);
    expect(
      (await get(t.app, "/api/external-calendars/today").set("Cookie", strange).expect(200)).body
        .events,
    ).toEqual([]);
    await patch(t.app, path).set("Cookie", strange).send({ name: "X" }).expect(404);
    await del(t.app, path).set("Cookie", strange).expect(404);
    await get(t.app, "/api/external-calendars").expect(401);
    await get(t.app, "/api/external-calendars/today").expect(401);
    await patch(t.app, path)
      .set("Cookie", cookies["anna"] ?? "")
      .send({ name: "" })
      .expect(400);
    const renamed = await patch(t.app, path)
      .set("Cookie", cookies["anna"] ?? "")
      .send({ name: "Privat" })
      .expect(200);
    expect(renamed.body.name).toBe("Privat");
    await del(t.app, path)
      .set("Cookie", cookies["anna"] ?? "")
      .expect(204);
    expect(await t.prisma.externalCalendar.count()).toBe(0);
  });
});

describe("the appointments of today (F8)", () => {
  it("gives them in minutes of the own day, whole days first", async () => {
    fetcher.answers.set(
      URL_A,
      file(
        ["SUMMARY:Termin", "LOCATION:Raum 2", "DTSTART:20261126T080000Z", "DTEND:20261126T093000Z"],
        ["SUMMARY:Messe", "DTSTART;VALUE=DATE:20261125", "DTEND;VALUE=DATE:20261128"],
        ["SUMMARY:Nachtzug", "DTSTART:20261125T210000Z", "DTEND:20261126T050000Z"],
        ["SUMMARY:Spät", "DTSTART:20261126T220000Z", "DTEND:20261127T020000Z"],
        ["SUMMARY:Gestern", "DTSTART:20261125T210000Z", "DTEND:20261125T230000Z"],
        ["SUMMARY:Morgen", "DTSTART:20261127T080000Z", "DTEND:20261127T090000Z"],
      ),
    );
    await service.create(who("anna"), { name: "Büro", url: URL_A }, NOW);
    const today = await service.today(who("anna"), NOW);
    expect(today).toMatchObject({ day: "2026-11-26", failed: [] });
    expect(lines(today)).toEqual([
      ["Messe", null, null],
      ["Nachtzug", 0, 360],
      ["Termin", 540, 90],
      ["Spät", 1380, 60],
    ]);
    expect(today.events[2]).toMatchObject({ calendar: "Büro", location: "Raum 2" });
    // The next day, without asking again before it is due.
    expect(lines(await service.today(who("anna"), later(14 * 60)))).toEqual([
      ["Messe", null, null],
      ["Spät", 0, 180],
      ["Morgen", 540, 60],
    ]);
  });

  it("asks at most every 15 minutes, and keeps the last good ones when it fails", async () => {
    fetcher.answers.set(
      URL_A,
      file(["SUMMARY:Alt", "DTSTART:20261126T080000Z", "DTEND:20261126T090000Z"]),
    );
    await service.create(who("anna"), { name: "Büro", url: URL_A }, NOW);
    await service.today(who("anna"), later(14));
    expect(fetcher.asked).toHaveLength(1);

    fetcher.answers.set(URL_A, "unreachable");
    // Two windows at once ask once.
    const [first] = await Promise.all([
      service.today(who("anna"), later(16)),
      service.today(who("anna"), later(16)),
    ]);
    expect(fetcher.asked).toHaveLength(2);
    expect(lines(first)).toEqual([["Alt", 540, 60]]);
    const kept = await service.today(who("anna"), later(17));
    expect(kept.failed).toEqual(["Büro"]);
    expect(await service.list(who("anna"))).toMatchObject([
      { problem: "unreachable", fetchedAt: NOW.toISOString() },
    ]);

    fetcher.answers.set(
      URL_A,
      file(["SUMMARY:Neu", "DTSTART:20261126T100000Z", "DTEND:20261126T110000Z"]),
    );
    const fresh = await service.today(who("anna"), later(40));
    expect(fresh.failed).toEqual([]);
    expect(lines(fresh)).toEqual([["Neu", 660, 60]]);
  });
});
