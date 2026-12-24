import type { BoardInfo, ColumnInfo, ProjectDetails, TaskSummary } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// The limit of a column in the interface (C13, plan step 5): "3/5" in its
// head and on its button on a phone, reached and exceeded in words and with a sign, set in a
// small field in the head and taken off in its menu. Nothing refuses a card.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000001${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };

const project: ProjectDetails = {
  id: ID(5),
  name: "Kunden-Onboarding",
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  shares: [],
};
const open: ColumnInfo = { id: ID(11), name: "Offen", position: 0, done: false, limit: 3 };
const work: ColumnInfo = { id: ID(12), name: "In Arbeit", position: 1, done: false, limit: 1 };
const check: ColumnInfo = { id: ID(13), name: "Prüfen", position: 2, done: false, limit: 1 };
const done: ColumnInfo = { id: ID(14), name: "Erledigt", position: 3, done: true, limit: null };

const card = (
  n: number,
  column: ColumnInfo,
  position: number,
  extra: Partial<TaskSummary> = {},
): TaskSummary => ({
  id: ID(n),
  projectId: project.id,
  columnId: column.id,
  title: `Karte ${String(n)}`,
  done: false,
  position,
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
  ...extra,
});

// Offen: 2 of 3 and one checked off in it; In Arbeit: 1 of 1; Prüfen: 2 of 1.
const start: BoardInfo = {
  columns: [open, work, check, done],
  tasks: [
    card(21, open, 0, { priority: "HIGH", assignees: [anna] }),
    card(22, open, 1),
    card(23, open, 2, { done: true }),
    card(24, work, 0),
    card(25, check, 0),
    card(26, check, 1),
    card(27, done, 0, { done: true }),
  ],
};

function limitApi(role: ProjectDetails["role"] = "OWNER") {
  let board = start;
  const current = { ...project, role };
  return mockApi({
    handler: (call) => {
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [current] };
        if (call.path === `/projects/${project.id}`) return { body: current };
        if (call.path === `/projects/${project.id}/board`) return { body: board };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
        return undefined;
      }
      if (call.method === "PATCH" && call.path.startsWith("/columns/")) {
        const id = call.path.slice("/columns/".length);
        const { limit } = call.body as { limit?: number | null };
        board = {
          ...board,
          columns: board.columns.map((column) =>
            column.id === id && limit !== undefined ? { ...column, limit } : column,
          ),
        };
        return { body: board.columns };
      }
      return undefined;
    },
  });
}

const head = (name: string) => {
  const heading = screen.getByRole("heading", { level: 2, name });
  const row = heading.parentElement;
  if (!row) throw new Error("no head");
  return row;
};
const countIn = (name: string) => head(name).querySelector<HTMLElement>("[data-column-limit]");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the limit of a column on the board (C13)", () => {
  it("shows the open cards against the limit, reached and exceeded in words and with a sign", async () => {
    limitApi();
    renderApp(`/projects/${project.id}`);
    await screen.findByRole("heading", { level: 2, name: "Offen" });

    // Under the limit; a checked-off card lies in the column, so the number says "offen".
    const under = countIn("Offen");
    expect(under).toHaveAttribute("data-column-limit", "under");
    expect(under).toHaveTextContent("2/3 offen");
    expect(under).toHaveAttribute("title", "2 von höchstens 3 offenen Karten");
    expect(under?.querySelector(".sr-only")).toHaveTextContent("2 von höchstens 3 offenen Karten");

    const reached = countIn("In Arbeit");
    expect(reached).toHaveAttribute("data-column-limit", "reached");
    expect(reached).toHaveClass("font-semibold", "text-foreground");
    expect(reached).toHaveAttribute(
      "title",
      "1 von höchstens 1 offenen Karten, Höchstzahl erreicht",
    );
    expect(reached?.querySelector("svg")).toBeNull();

    const over = countIn("Prüfen");
    expect(over).toHaveAttribute("data-column-limit", "over");
    expect(over).toHaveClass("text-destructive");
    expect(over).toHaveTextContent("2/1");
    expect(over).toHaveAttribute(
      "title",
      "2 von höchstens 1 offenen Karten, Höchstzahl überschritten",
    );
    // The colour is never the only sign: a warning sign stands in front.
    expect(over?.querySelector("svg")).not.toBeNull();

    // The done column has no limit: it counts its cards as before.
    expect(countIn("Erledigt")).toBeNull();
    expect(head("Erledigt")).toHaveTextContent("1 Aufgabe");
  });

  it("shows no limit with a filter or in lanes: there the number counts the cards in sight", async () => {
    limitApi();
    const { unmount } = renderApp(`/projects/${project.id}?prio=HIGH`);
    await screen.findByRole("heading", { level: 2, name: "Offen" });
    expect(document.querySelector("[data-column-limit]")).toBeNull();
    expect(head("Offen")).toHaveTextContent("1 Aufgabe");
    unmount();

    limitApi();
    renderApp(`/projects/${project.id}?gruppe=person`);
    await screen.findAllByRole("group", { name: /^Board der Bahn / });
    expect(document.querySelector("[data-column-limit]")).toBeNull();
  });

  it("says the same on the buttons of the columns on a phone, in words for screen readers", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("width <"),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    Element.prototype.scrollTo = () => undefined;
    limitApi();
    renderApp(`/projects/${project.id}`);
    const tabs = within(await screen.findByRole("toolbar", { name: "Spalten" }));
    expect(tabs.getAllByRole("button").map((tab) => tab.textContent)).toEqual([
      "Offen 2/3 offen2 von höchstens 3 offenen Karten",
      "In Arbeit 1/11 von höchstens 1 offenen Karten, Höchstzahl erreicht",
      "Prüfen 2/12 von höchstens 1 offenen Karten, Höchstzahl überschritten",
      "Erledigt Erledigt-Spalte 11 Aufgabe",
    ]);
    expect(tabs.getByRole("button", { name: /^Prüfen/ })).toHaveAccessibleName(
      "Prüfen 2 von höchstens 1 offenen Karten, Höchstzahl überschritten",
    );
  });

  it("is set in a small field in the head: Enter saves, a wrong value shows an error", async () => {
    const user = userEvent.setup();
    const { calls } = limitApi();
    renderApp(`/projects/${project.id}`);
    const menu = await screen.findByRole("button", { name: "Menü der Spalte In Arbeit" });
    await user.click(menu);
    await user.click(await screen.findByRole("menuitem", { name: "Höchstzahl …" }));

    const field = await screen.findByRole("textbox", { name: "Höchstzahl für In Arbeit" });
    expect(field).toHaveFocus();
    expect(field).toHaveValue("1");
    expect(field).toHaveAttribute("inputmode", "numeric");
    expect(field).toHaveAccessibleDescription("Leer heißt: ohne Höchstzahl.");

    await user.clear(field);
    await user.type(field, "0{Enter}");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription("Bitte eine ganze Zahl von 1 bis 99 eingeben.");
    expect(field).toHaveFocus();

    await user.clear(field);
    await user.type(field, "4{Enter}");
    await waitFor(() => {
      expect(countIn("In Arbeit")).toHaveTextContent("1/4");
    });
    expect(calls.filter((call) => call.method === "PATCH")).toEqual([
      { method: "PATCH", path: `/columns/${work.id}`, body: { limit: 4 } },
    ]);
    expect(screen.queryByRole("textbox", { name: "Höchstzahl für In Arbeit" })).toBeNull();
    // Ended with a key: the focus goes back to the menu it was asked from.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Menü der Spalte In Arbeit" })).toHaveFocus();
    });
  });

  it("takes empty as no limit, saves when the field is left, and gives up with Escape", async () => {
    const user = userEvent.setup();
    const { calls } = limitApi();
    renderApp(`/projects/${project.id}`);
    const patches = () => calls.filter((call) => call.method === "PATCH");

    await user.click(await screen.findByRole("button", { name: "Menü der Spalte Offen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Höchstzahl …" }));
    let field = await screen.findByRole("textbox", { name: "Höchstzahl für Offen" });
    await user.clear(field);
    await user.type(field, "7{Escape}");
    expect(screen.queryByRole("textbox", { name: "Höchstzahl für Offen" })).toBeNull();
    expect(patches()).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Menü der Spalte Offen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Höchstzahl …" }));
    field = await screen.findByRole("textbox", { name: "Höchstzahl für Offen" });
    await user.clear(field);
    // Leaving the field saves: empty means no limit.
    await user.click(screen.getByRole("heading", { level: 1 }));
    await waitFor(() => {
      expect(patches()).toEqual([
        { method: "PATCH", path: `/columns/${open.id}`, body: { limit: null } },
      ]);
    });
    await waitFor(() => {
      expect(countIn("Offen")).toBeNull();
    });
    expect(head("Offen")).toHaveTextContent("3 Aufgaben");
  });

  it("is taken off in the menu, which has neither entry at the done column", async () => {
    const user = userEvent.setup();
    const { calls } = limitApi();
    renderApp(`/projects/${project.id}`);
    await user.click(await screen.findByRole("button", { name: "Menü der Spalte Prüfen" }));
    await user.click(await screen.findByRole("menuitem", { name: "Höchstzahl entfernen" }));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toEqual([
        { method: "PATCH", path: `/columns/${check.id}`, body: { limit: null } },
      ]);
    });

    await user.click(screen.getByRole("button", { name: "Menü der Spalte Erledigt" }));
    const entries = within(await screen.findByRole("menu"))
      .getAllByRole("menuitem")
      .map((item) => item.textContent);
    expect(entries).toContain("Umbenennen");
    expect(entries).not.toContain("Höchstzahl …");
    expect(entries).not.toContain("Höchstzahl entfernen");
  });

  it("offers no field to a reader, who still sees the limit", async () => {
    limitApi("READ");
    renderApp(`/projects/${project.id}`);
    await screen.findByRole("heading", { level: 2, name: "Offen" });
    expect(screen.queryByRole("button", { name: /^Menü der Spalte/ })).toBeNull();
    expect(countIn("Prüfen")).toHaveAttribute("data-column-limit", "over");
  });
});
