import type { CustomerOverview, CustomerPage, ViewTask, Workload } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi } from "@/test/api-mock";
import { renderApp } from "@/test/render";

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;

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
  projectName: "Netz",
  role: "EDIT",
  ...extra,
});

/** A name whose parts stand in own boxes: the browser parts them, the test environment does not. */
const named = (words: string) =>
  new RegExp(`^${words.replaceAll(".", "\\.").replaceAll(" ", "\\s*")}$`);

/** Answers the reports by path (without the query) and keeps what was asked. */
function reportsApi(answers: Record<string, unknown>) {
  const asked: string[] = [];
  mockApi({
    handler: (call: MockCall) => {
      if (!call.path.startsWith("/reports/")) return undefined;
      asked.push(call.path);
      const [path = ""] = call.path.split("?");
      return path in answers
        ? { body: answers[path] }
        : { status: 404, body: { code: "NOT_FOUND" } };
    },
  });
  return asked;
}

const acme: CustomerOverview = {
  id: ID(1),
  name: "ACME",
  code: "ACME",
  status: "ACTIVE",
  open: 3,
  overdue: 1,
};
const old: CustomerOverview = {
  ...acme,
  id: ID(2),
  name: "Alt",
  code: "ALT",
  status: "ARCHIVED",
  open: 0,
  overdue: 0,
};

describe("Auswertung → Kunden (C17)", () => {
  it("lists the customers with their numbers; archived ones on request", async () => {
    const user = userEvent.setup();
    reportsApi({ "/reports/customers": [acme, old] });
    renderApp("/reports/customers");
    const row = await screen.findByRole("link", { name: named("ACME 3 Aufgaben 1 überfällig") });
    expect(row).toHaveAttribute("href", `/reports/customers/${ID(1)}`);
    expect(screen.queryByRole("link", { name: /^Alt/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Archivierte zeigen (1)" }));
    expect(screen.getByRole("link", { name: named("Alt Archiviert Nichts offen") })).toBeVisible();
  });

  it("shows projects, time and the open tasks of a customer by date", async () => {
    const page: CustomerPage = {
      customer: { id: ID(1), name: "ACME", code: "ACME", status: "ACTIVE" },
      projects: [
        { id: ID(90), name: "Netz", kind: "PROJECT", color: "blau", open: 2, overdue: 1, done: 4 },
      ],
      tasks: [task(10, "Router", { dueDate: "2020-01-01" }), task(11, "Irgendwann")],
      open: 5,
      overdue: 1,
      minutes: { month: 90, lastMonth: 0 },
    };
    reportsApi({ [`/reports/customers/${ID(1)}`]: page });
    renderApp(`/reports/customers/${ID(1)}`);
    expect(await screen.findByRole("heading", { level: 1, name: "ACME" })).toBeVisible();
    expect(
      screen.getByRole("link", { name: named("Netz 2 offen, 4 erledigt 1 überfällig") }),
    ).toHaveAttribute("href", `/projects/${ID(90)}`);
    const time = screen.getByRole("link", { name: named("Dieser Monat 1 Std. 30 Min.") });
    expect(time.getAttribute("href")).toContain(`kunde=${ID(1)}`);
    expect(
      within(screen.getByRole("region", { name: "Überfällig" })).getByText("Router"),
    ).toBeVisible();
    expect(
      within(screen.getByRole("region", { name: "Ohne Fälligkeit" })).getByText("Irgendwann"),
    ).toBeVisible();
    expect(screen.getByText("Die ersten 2 von 5 Aufgaben.")).toBeVisible();
  });

  it("says so when there is no such customer", async () => {
    reportsApi({});
    renderApp(`/reports/customers/${ID(3)}`);
    expect(await screen.findByText("Diesen Kunden gibt es nicht.")).toBeVisible();
  });
});

describe("Auswertung → Auslastung (C18)", () => {
  const workload: Workload = {
    weeks: ["2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"],
    rows: [
      {
        user: { id: ID(5), name: "Anna Kern", initials: "AK" },
        cells: {
          overdue: { tasks: 1, minutes: 0, withoutEstimate: 1 },
          "2026-12-21": { tasks: 2, minutes: 2400, withoutEstimate: 0 },
        },
        total: { tasks: 3, minutes: 2400, withoutEstimate: 1 },
      },
      {
        user: null,
        cells: { none: { tasks: 1, minutes: 30, withoutEstimate: 0 } },
        total: { tasks: 1, minutes: 30, withoutEstimate: 0 },
      },
    ],
  };

  it("shows tasks and work left per person and week, with words for a lot", async () => {
    reportsApi({ "/reports/workload": workload });
    renderApp("/reports/workload");
    const table = await screen.findByRole("table", { name: "Offene Aufgaben je Person und Woche" });
    expect(within(table).getAllByRole("columnheader")).toHaveLength(10);
    expect(
      within(table).getByRole("button", {
        name: named("Anna Kern, Diese Woche: 2 Aufgaben 40 Std. viel"),
      }),
    ).toBeVisible();
    expect(
      within(table).getByRole("button", {
        name: named("Anna Kern, Überfällig: 1 Aufgabe 1 ohne Schätzung"),
      }),
    ).toBeVisible();
    expect(
      within(table).getByRole("button", { name: named("Niemand, Ohne Datum: 1 Aufgabe 30 Min.") }),
    ).toBeVisible();
  });

  it("opens the tasks of a cell below the table and takes the keyboard there", async () => {
    const user = userEvent.setup();
    const asked = reportsApi({
      "/reports/workload": workload,
      "/reports/workload/tasks": [task(10, "Router"), task(11, "Kabel")],
    });
    renderApp("/reports/workload");
    const cell = await screen.findByRole("button", { name: /^Anna Kern, Diese Woche/ });
    await user.click(cell);
    const heading = await screen.findByRole("heading", { name: "Anna Kern, Diese Woche" });
    await waitFor(() => {
      expect(heading).toHaveFocus();
    });
    expect(cell).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("Router")).toBeVisible();
    expect(asked).toContain(`/reports/workload/tasks?userId=${ID(5)}&cell=2026-12-21`);
  });
});
