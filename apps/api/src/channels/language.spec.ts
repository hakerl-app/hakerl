import type { WeekReport } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import { handoverComment } from "../ai/handover.service.js";
import { taskEvent } from "../calendar/task-event.js";
import { descriptionOf, titleOf } from "../mail-inbox/mail-text.js";
import { weekMailFor } from "../reports/week-mail.js";
import { type MailItem, mailFor } from "./mail-content.js";
import { teamsCard } from "./teams-card.js";
import { sentenceOf } from "./texts.js";

// What the server writes itself, in English (J8). The German texts have tests of their own.

const APP = "https://hakerl.example.at";
const item: MailItem = {
  id: "n1",
  type: "ASSIGNED",
  title: "Swap the router",
  actorName: "Max Steiner",
  taskId: "t1",
  projectId: "p1",
};
/** Letters and words that only German has. */
const GERMAN = /[äöüßÄÖÜ„]|\b(?:und|der|die|das|bis|von|Aufgabe|fällig|Hakerl ein)\b/;

describe("the texts of the server in English (J8)", () => {
  it("writes one notification, several, and the daily mail", () => {
    const one = mailFor("anna@example.com", [item], APP, "en");
    expect(one.subject).toBe("Hakerl: Max Steiner assigned “Swap the router” to you");
    expect(mailFor("a@example.com", [item, item], APP, "en").subject).toBe(
      "Hakerl: 2 new notifications",
    );
    const daily = mailFor("a@example.com", [item], APP, "en", true);
    expect(daily.subject).toBe("Hakerl: summary with 1 notification");
    for (const mail of [one, daily]) expect(mail.text).not.toMatch(GERMAN);
  });

  it("writes days and months the British way", () => {
    const at = { title: "2026-12-24T10:00:00.000Z", actorName: null };
    expect(sentenceOf({ type: "BACKUP_PROBLEM", ...at }, "en")).toContain("24 December 2026");
    expect(sentenceOf({ type: "AI_BUDGET_WARNING", title: "2026-11", actorName: null }, "en")).toBe(
      "AI budget for November 2026: more than 80% is spent",
    );
  });

  it("writes the weekly report", () => {
    const empty = { total: 0, tasks: [] };
    const report = {
      from: "2026-12-21",
      to: "2026-12-27",
      done: {
        total: 7,
        tasks: [
          {
            id: "t1",
            title: "Swap the router",
            day: "2026-12-22",
            people: ["Anna Kern"],
            project: { id: "p1", name: "Network" },
            customer: null,
          },
        ],
      },
      overdue: empty,
      next: empty,
    } as unknown as WeekReport;
    const mail = weekMailFor("anna@example.com", report, APP, "en");
    expect(mail.subject).toBe("Hakerl: weekly report 21 Dec to 27 Dec 2026");
    expect(mail.text).toContain("- Swap the router (22 Dec · Anna Kern)");
    expect(mail.text).toContain("and 6 more");
    expect(mail.text).not.toMatch(GERMAN);
  });

  it("writes the card for Teams", () => {
    const card = JSON.stringify(
      teamsCard({
        projectName: "Network",
        language: "en",
        lines: [
          { type: "TASK_CREATED", title: "Router", due: "2030-01-15", actorName: "Anna Kern" },
          { type: "OVERDUE", title: "Switch", due: "2030-01-14", actorName: null },
        ],
        link: APP,
      }),
    );
    expect(card).toContain("New task: “Router” · due 15 Jan 2030 · by Anna Kern");
    expect(card).toContain("Overdue: “Switch” · due since 14 Jan 2030");
    expect(card).toContain("Open in Hakerl");
    expect(card).not.toMatch(GERMAN);
  });

  it("writes handover, mail to task and calendar", () => {
    expect(handoverComment("Max Steiner", "Half done", "Call them", "en")).toBe(
      "Handover to @Max Steiner.\nStatus: Half done\nNext step: Call them",
    );
    expect(titleOf("", "2026-12-18", "en")).toBe("E-mail of 18 Dec 2026");
    expect(descriptionOf("Hi", ["a.exe"], "en")).toBe("Hi\n\nAttachments left out: a.exe.");
    const event = taskEvent(
      {
        id: "t1",
        title: "Router",
        milestone: false,
        dueDate: null,
        dueAt: null,
        startDate: null,
        deadline: new Date("2026-12-24T00:00:00.000Z"),
        updatedAt: new Date(0),
      },
      null,
      "en",
    );
    expect(event?.summary).toBe("Router (hard deadline)");
  });
});
