import type { BoardInfo, ProjectDetails, ViewTask } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

import { printPathOf, sourceOf } from "./print-path";

// The print view (B9, plan step 13): a sheet of its own for lists, the inbox,
// the fixed views, "Mein Tag", saved filters and the matrix, with words instead of signs.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000005${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };

const task = (n: number, title: string, extra: Partial<ViewTask> = {}): ViewTask => ({
  id: ID(n),
  projectId: ID(90),
  columnId: ID(91),
  title,
  done: false,
  position: n,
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
  projectColor: null,
  role: "EDIT",
  ...extra,
});

const project: ProjectDetails = {
  id: ID(90),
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
const board: BoardInfo = {
  columns: [
    { id: ID(91), name: "Offen", position: 0, done: false },
    { id: ID(92), name: "Erledigt", position: 1, done: true },
  ],
  tasks: [
    task(1, "Router tauschen", { priority: "HIGH", assignees: [anna] }),
    task(2, "Kabel bestellen"),
    task(3, "Alt", { columnId: ID(92), done: true }),
  ],
};

function printApi() {
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method !== "GET") return undefined;
      if (call.path === "/views/important") {
        return {
          body: [
            task(1, "Router tauschen", {
              starred: true,
              priority: "HIGH",
              assignees: [anna],
              labels: [{ id: ID(50), name: "Netzwerk", color: "blau" }],
              subtaskCount: 5,
              subtaskDoneCount: 2,
              milestone: true,
            }),
          ],
        };
      }
      if (call.path === "/views/matrix") {
        return {
          body: [task(1, "Brennt", { starred: true, priority: "HIGH" }), task(2, "Später")],
        };
      }
      if (call.path === "/projects") return { body: [project] };
      if (call.path === `/projects/${project.id}`) return { body: project };
      if (call.path === `/projects/${project.id}/board`) return { body: board };
      return undefined;
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the ways to the print view (B9)", () => {
  it("knows the pages that have one, and leads back to them", () => {
    expect(printPathOf("/my-day")).toBe("/print/views/my-day");
    expect(printPathOf("/planned", "?zeige=today")).toBe("/print/views/planned?zeige=today");
    expect(printPathOf("/matrix")).toBe("/print/views/matrix");
    expect(printPathOf(`/filters/${ID(7)}`)).toBe(`/print/filters/${ID(7)}`);
    expect(printPathOf(`/projects/${ID(90)}`, "?prio=HIGH")).toBe(
      `/print/projects/${ID(90)}?prio=HIGH`,
    );
    expect(printPathOf("/settings/appearance")).toBeNull();
    expect(printPathOf(`/projects/${ID(90)}/settings`)).toBeNull();
    expect(sourceOf("views/planned", "?zeige=today")).toBe("/planned?zeige=today");
    expect(sourceOf("views/inbox")).toBe("/inbox");
    expect(sourceOf(`projects/${ID(90)}`, "?prio=HIGH")).toBe(`/projects/${ID(90)}?prio=HIGH`);
  });
});

describe("the print view (B9)", () => {
  it("shows a task with words instead of signs, and nothing to click in the sheet", async () => {
    printApi();
    renderApp("/print/views/important");
    const heading = await screen.findByRole("heading", { level: 1, name: "Wichtig" });
    expect(heading.closest("header")).not.toBeNull();
    const sheet = screen.getByRole("main");
    const row = (await within(sheet).findByText("Router tauschen")).closest("li");
    expect(row).toHaveTextContent(
      "Offen: Router tauschenPriorität: Hoch · Wichtig · Anna Kern · Netzwerk · Kunden-Onboarding · 2/5 Unteraufgaben · Meilenstein",
    );
    expect(within(sheet).queryByRole("checkbox")).toBeNull();
    expect(within(sheet).queryByRole("button")).toBeNull();
    expect(within(sheet).queryByRole("link")).toBeNull();
    expect(screen.getByText(/^Stand: .* · 1 Aufgabe$/)).toBeVisible();
    // The bar for the screen: back, print, and the hint about PDF.
    expect(screen.getByRole("link", { name: "Zurück" })).toHaveAttribute("href", "/important");
    expect(screen.getByRole("button", { name: "Drucken" })).toBeVisible();
    expect(
      screen.getByText("Im Druckdialog kannst du auch „Als PDF speichern“ wählen."),
    ).toBeVisible();
  });

  it("prints the matrix by its fields", async () => {
    printApi();
    renderApp("/print/views/matrix");
    await screen.findByRole("heading", { level: 1, name: "Matrix" });
    const headings = (await screen.findAllByRole("heading", { level: 2 })).map(
      (entry) => entry.textContent,
    );
    expect(headings).toEqual([
      "Sofort tun (Wichtig · dringend) 1 Aufgabe",
      "Später (Nicht wichtig · nicht dringend) 1 Aufgabe",
    ]);
  });

  it("prints the open tasks of a project by columns, with the filter in words", async () => {
    printApi();
    renderApp(`/print/projects/${project.id}?prio=HIGH`);
    await screen.findByRole("heading", { level: 1, name: "Kunden-Onboarding" });
    expect(await screen.findByText("Router tauschen")).toBeVisible();
    expect(screen.queryByText("Kabel bestellen")).toBeNull();
    expect(screen.queryByText("Alt")).toBeNull();
    expect(screen.getByText(/· Filter: Priorität: Hoch$/)).toBeVisible();
  });

  it("brings up the print dialog once when opened from „Drucken“, not after a reload", async () => {
    const print = vi.fn();
    vi.stubGlobal("print", print);
    printApi();
    const user = userEvent.setup();
    renderApp("/important");
    await screen.findByRole("heading", { level: 1, name: "Wichtig" });
    await user.click(screen.getByRole("link", { name: "Drucken" }));
    await screen.findByText("Router tauschen");
    await waitFor(() => {
      expect(print).toHaveBeenCalledTimes(1);
    });
  });

  it("does not print by itself when the address is opened", async () => {
    const print = vi.fn();
    vi.stubGlobal("print", print);
    printApi();
    renderApp("/print/views/important");
    await screen.findByText("Router tauschen");
    expect(print).not.toHaveBeenCalled();
  });

  it("prints the board with every column, its limit, and the done column with its tasks", async () => {
    mockApi({
      handler: (call: MockCall) => {
        if (call.method !== "GET") return undefined;
        if (call.path === "/projects") return { body: [project] };
        if (call.path === `/projects/${project.id}`) return { body: project };
        if (call.path === `/projects/${project.id}/board`) {
          return {
            body: {
              ...board,
              columns: [{ ...board.columns[0], limit: 3 }, board.columns[1]],
            },
          };
        }
        return undefined;
      },
    });
    renderApp(`/print/projects/${project.id}?ansicht=board`);
    await screen.findByText("Router tauschen");
    expect(screen.getAllByRole("heading", { level: 2 }).map((entry) => entry.textContent)).toEqual([
      "Offen 2 Aufgaben · höchstens 3",
      "Erledigt 1 Aufgabe",
    ]);
    expect(screen.getByText("Alt").closest("li")).toHaveTextContent("Erledigt: Alt");
  });

  it("prints lanes with the column in each row", async () => {
    printApi();
    renderApp(`/print/projects/${project.id}?ansicht=board&gruppe=person`);
    await screen.findByText("Router tauschen");
    expect(screen.getAllByRole("heading", { level: 2 }).map((entry) => entry.textContent)).toEqual([
      "Anna Kern 1 Aufgabe",
      "Niemand 1 Aufgabe",
    ]);
    expect(screen.getByText("Router tauschen").closest("li")).toHaveTextContent("Offen");
  });

  it("prints the table as a table with its columns and its order", async () => {
    printApi();
    renderApp(`/print/projects/${project.id}?ansicht=tabelle&sortierung=titel&richtung=ab`);
    const table = await screen.findByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Titel", "Erledigt", "Spalte", "Zuständig", "Fälligkeit", "Priorität", "Labels"]);
    expect(
      within(table)
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.firstElementChild?.textContent),
    ).toEqual(["Router tauschen", "Kabel bestellen", "Alt"]);
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("Hoch");
  });
});
