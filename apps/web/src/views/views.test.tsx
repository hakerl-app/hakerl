import type { ViewCounts, ViewTask } from "@hakerl/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { groupByDay } from "./groups";

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
// Thursday 26 November 2026, 11:00 in Vienna (the time zone of the test user).
const NOW = new Date("2026-11-26T10:00:00.000Z");

const task = (n: number, title: string, extra: Partial<ViewTask> = {}): ViewTask => ({
  id: ID(n),
  projectId: ID(90),
  columnId: ID(91),
  title,
  done: false,
  position: 0,
  dueDate: null,
  dueAt: null,
  priority: "NONE",
  starred: false,
  assignees: [],
  labels: [],
  subtaskCount: 0,
  subtaskDoneCount: 0,
  attachmentCount: 0,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  customer: null,
  projectName: "Kunden-Onboarding",
  role: "EDIT",
  ...extra,
});

const planned: ViewTask[] = [
  task(1, "Längst fällig", { dueDate: "2026-11-20" }),
  task(2, "Heute früh, schon vorbei", { dueDate: "2026-11-26", dueAt: "2026-11-26T08:00:00.000Z" }),
  task(3, "Heute ohne Uhrzeit", { dueDate: "2026-11-26", projectName: "Intern", role: "READ" }),
  task(4, "Heute 14:00", { dueDate: "2026-11-26", dueAt: "2026-11-26T13:00:00.000Z" }),
  task(5, "Morgen", { dueDate: "2026-11-27" }),
  task(6, "Nächste Woche", { dueDate: "2026-12-03" }),
];
const counts: ViewCounts = { today: 3, planned: 6, important: 1, assigned: 0, overdue: 2 };

function viewsApi(lists: Partial<Record<string, ViewTask[]>> = {}, viewCounts = counts) {
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === "/views/counts") return { body: viewCounts };
        const view = /^\/views\/(\w+)$/.exec(call.path)?.[1];
        if (view) return { body: lists[view] ?? [] };
        return undefined;
      }
      return { body: {} };
    },
  });
}

beforeEach(() => {
  // Only the clock is faked: the views sort tasks into "overdue", "today" and "tomorrow".
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Geplant (B2, SPEC 4.3)", () => {
  it("groups everything with a due date by day, overdue first", async () => {
    viewsApi({ planned });
    renderApp("/planned");
    const main = await screen.findByRole("main");
    await within(main).findByRole("link", { name: /Längst fällig/ });
    const sections = within(main).getAllByRole("region");
    expect(
      sections.map((section) => [
        within(section).getByRole("heading", { level: 2 }).textContent,
        within(section)
          .getAllByRole("listitem")
          .map((row) => within(row).getAllByRole("link")[0]?.textContent),
      ]),
    ).toEqual([
      [
        "Überfällig",
        ["Längst fälligKunden-Onboarding", "Heute früh, schon vorbeiKunden-Onboarding"],
      ],
      ["Heute", ["Heute ohne UhrzeitIntern", "Heute 14:00Kunden-Onboarding"]],
      ["Morgen", ["MorgenKunden-Onboarding"]],
      ["Do., 03.12.2026", ["Nächste WocheKunden-Onboarding"]],
    ]);
  });

  it("offers the narrower looks Heute and Überfällig with their counters", async () => {
    const user = userEvent.setup();
    const { calls } = viewsApi({
      planned,
      today: planned.slice(1, 4),
      overdue: planned.slice(0, 2),
    });
    renderApp("/planned");
    const filters = await screen.findByRole("navigation", { name: "Auswahl" });
    await waitFor(() => {
      expect(
        within(filters)
          .getAllByRole("link")
          .map((link) => link.textContent),
      ).toEqual(["Alle66 Aufgaben", "Heute33 Aufgaben", "Überfällig22 Aufgaben"]);
    });
    // Exactly one of the three is the current one, also for screen readers.
    const current = () =>
      within(filters)
        .getAllByRole("link")
        .filter((link) => link.getAttribute("aria-current") === "page")
        .map((link) => link.textContent);
    expect(current()).toEqual(["Alle66 Aufgaben"]);

    await user.click(within(filters).getByRole("link", { name: /^Überfällig/ }));
    await waitFor(() => {
      expect(calls.some((call) => call.path === "/views/overdue")).toBe(true);
    });
    expect(current()).toEqual(["Überfällig22 Aufgaben"]);
    const main = screen.getByRole("main");
    await waitFor(() => {
      expect(
        within(main)
          .getAllByRole("listitem")
          .filter((row) => row.closest("nav") === null)
          .map((row) => within(row).getAllByRole("link")[0]?.textContent),
      ).toEqual(["Längst fälligKunden-Onboarding", "Heute früh, schon vorbeiKunden-Onboarding"]);
    });
    // A narrower look is a plain list: no day headings.
    expect(within(main).queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
    expect(within(filters).getByRole("link", { name: /^Überfällig/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("opens a narrower look from its address", async () => {
    const { calls } = viewsApi({ today: planned.slice(2, 4) });
    renderApp("/planned?zeige=today");
    expect(await screen.findByRole("link", { name: /Heute 14:00/ })).toBeInTheDocument();
    expect(calls.some((call) => call.path === "/views/planned")).toBe(false);
  });

  it("says when nothing is planned, due today or overdue", async () => {
    viewsApi();
    const { router } = renderApp("/planned");
    expect(await screen.findByRole("heading", { name: "Nichts geplant" })).toBeInTheDocument();
    expect(
      screen.getByText("Aufgaben mit einer Fälligkeit stehen hier, nach Tagen geordnet."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aufgabe notieren" })).toBeInTheDocument();

    // A narrower look that is empty leads back to all planned tasks.
    await router.navigate("/planned?zeige=today");
    expect(
      await screen.findByRole("heading", { name: "Heute ist nichts fällig" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Alle geplanten Aufgaben" })).toHaveAttribute(
      "href",
      "/planned",
    );
    await router.navigate("/planned?zeige=overdue");
    expect(
      await screen.findByRole("heading", { name: "Nichts ist überfällig" }),
    ).toBeInTheDocument();
  });
});

describe("Wichtig and Mir zugewiesen (B2)", () => {
  it("lists the tasks with the project they come from", async () => {
    viewsApi({ important: [task(7, "Mit Stern", { starred: true, projectName: "Intern" })] });
    renderApp("/important");
    const row = (await screen.findByRole("link", { name: /Mit Stern/ })).closest("li");
    expect(within(row as HTMLElement).getByText("Intern")).toBeInTheDocument();
    expect(
      within(row as HTMLElement).getByRole("button", {
        name: "Wichtig, Markierung entfernen: Mit Stern",
      }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("stars and ticks a row at once while the answer is on its way, and takes it back on a refusal (V50)", async () => {
    const user = userEvent.setup();
    let refuse = false;
    mockApi({
      delay: (call) => (call.method === "PATCH" ? 300 : 0),
      handler: (call: MockCall) => {
        if (call.method === "GET") {
          if (call.path === "/views/counts") return { body: counts };
          if (call.path === "/views/planned")
            return { body: [task(5, "Morgen", { dueDate: "2026-11-27" })] };
          if (/^\/views\/\w+$/.test(call.path)) return { body: [] };
          return undefined;
        }
        return refuse
          ? { status: 403, body: { statusCode: 403, code: "FORBIDDEN", message: "no" } }
          : { body: {} };
      },
    });
    renderApp("/planned");
    const star = await screen.findByRole("button", { name: "Als wichtig markieren: Morgen" });
    await user.click(star);
    expect(screen.getByRole("button", { name: /^(?!Schnell).*: Morgen$/ })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    refuse = true;
    const box = screen.getByRole("checkbox", { name: "Erledigt: Morgen" });
    await waitFor(() => {
      expect(box).not.toHaveAttribute("aria-disabled");
    });
    await user.click(box);
    expect(box).toBeChecked();
    await waitFor(() => {
      expect(box).not.toBeChecked();
    });
    // The reason is said (the place of every message of the page is a live region).
    expect(
      screen
        .getAllByRole("alert")
        .some((alert) => alert.textContent.includes("Dafür fehlt dir die Berechtigung.")),
    ).toBe(true);
  });

  it("says when a view is empty", async () => {
    viewsApi();
    renderApp("/assigned");
    expect(
      await screen.findByRole("heading", { name: "Dir ist nichts zugewiesen" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Hier steht, wofür du zuständig bist.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aufgabe notieren" })).toBeInTheDocument();
  });

  it("opens the quick entry from the empty view and gives the focus back afterwards (V44, review)", async () => {
    const user = userEvent.setup();
    viewsApi();
    renderApp("/important");
    const note = await screen.findByRole("button", { name: "Aufgabe notieren" });
    await user.click(note);
    expect(await screen.findByRole("dialog", { name: "Neue Aufgabe" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(note).toHaveFocus();
    });

    // Where a click does not focus a button (Safari), the page itself holds the focus. Then
    // the focus goes to the menu, not nowhere: to "Neue Aufgabe" in the sidebar, or to the
    // button that opens the menu where the sidebar is not shown (as here: the test page has
    // no layout, so the sidebar counts as hidden).
    note.blur();
    expect(document.body).toHaveFocus();
    fireEvent.click(note);
    expect(await screen.findByRole("dialog", { name: "Neue Aufgabe" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Menü öffnen" })).toHaveFocus();
    });
  });

  it("checks a task off right in the view, where the role allows it", async () => {
    const user = userEvent.setup();
    const { calls } = viewsApi({
      assigned: [
        task(8, "Darf ich abhaken"),
        task(9, "Nur lesen", { role: "READ", starred: true }),
      ],
    });
    renderApp("/assigned");
    await user.click(await screen.findByRole("checkbox", { name: "Erledigt: Darf ich abhaken" }));
    expect(calls.filter((call) => call.method === "PATCH")).toEqual([
      { method: "PATCH", path: `/tasks/${ID(8)}`, body: { done: true } },
    ]);
    // A reader sees the task and its star but cannot change either.
    expect(screen.getByRole("checkbox", { name: "Erledigt: Nur lesen" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Nur lesen/ })).not.toBeInTheDocument();
  });
});

describe("counters in the sidebar (B2)", () => {
  it("shows how many tasks a view holds, in words for screen readers, and nothing for zero", async () => {
    viewsApi();
    renderApp("/important");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    await waitFor(() => {
      expect(
        within(nav).getByRole("link", { name: /^Geplant\s*,\s*6 Aufgaben$/ }),
      ).toBeInTheDocument();
    });
    expect(
      within(nav).getByRole("link", { name: /^Wichtig\s*,\s*1 Aufgabe$/ }),
    ).toBeInTheDocument();
    // Zero is not shown.
    expect(within(nav).getByRole("link", { name: "Mir zugewiesen" })).toBeInTheDocument();
  });
});

describe("groupByDay", () => {
  it("sorts into overdue, today, tomorrow and days in the user's calendar", () => {
    const groups = groupByDay(planned, NOW, "Europe/Vienna");
    expect(groups.map((group) => [group.kind, group.key, group.tasks.length])).toEqual([
      ["overdue", "overdue", 2],
      ["today", "2026-11-26", 2],
      ["tomorrow", "2026-11-27", 1],
      ["day", "2026-12-03", 1],
    ]);
  });

  it("follows the time zone: late in Vienna is tomorrow in Tokyo", () => {
    const late = [
      task(1, "23:30 in Wien", { dueDate: "2026-11-26", dueAt: "2026-11-26T22:30:00.000Z" }),
    ];
    expect(groupByDay(late, NOW, "Europe/Vienna").map((group) => group.kind)).toEqual(["today"]);
    expect(groupByDay(late, NOW, "Asia/Tokyo").map((group) => [group.kind, group.key])).toEqual([
      ["tomorrow", "2026-11-27"],
    ]);
  });

  it("leaves out tasks without a due date and returns nothing for nothing", () => {
    expect(groupByDay([task(1, "Ohne Fälligkeit")], NOW, "Europe/Vienna")).toEqual([]);
    expect(groupByDay([], NOW, "Europe/Vienna")).toEqual([]);
  });
});
