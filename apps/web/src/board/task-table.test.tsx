import type {
  BoardInfo,
  ColumnInfo,
  ProjectDetails,
  ProjectFieldInfo,
  TaskSummary,
} from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// The table of a project (C6) in the interface: on the data of the board, sorted by a click
// on the head of a column, with columns to show and hide, and with the filter of the board.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };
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
const open: ColumnInfo = { id: ID(11), name: "Offen", position: 0, done: false };
const work: ColumnInfo = { id: ID(12), name: "In Arbeit", position: 1, done: false };
const card = (
  n: number,
  title: string,
  column: ColumnInfo,
  position: number,
  extra: Partial<TaskSummary> = {},
): TaskSummary => ({
  id: ID(n),
  projectId: project.id,
  columnId: column.id,
  title,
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
const board: BoardInfo = {
  columns: [open, work],
  tasks: [
    card(21, "Firewall prüfen", open, 0, {
      assignees: [anna],
      labels: [{ id: ID(31), name: "Netzwerk", color: "blau" }],
      commentCount: 3,
    }),
    card(22, "Akkus bestellen", open, 1, { priority: "HIGH", assignees: [max] }),
    card(23, "Zertifikat verlängern", work, 0),
  ],
};

function tableApi(options: { project?: Partial<ProjectDetails> } = {}) {
  const current = { ...project, ...options.project };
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
      if (call.method === "PATCH" && call.path.startsWith("/tasks/")) {
        const task = board.tasks.find((entry) => `/tasks/${entry.id}` === call.path);
        return { body: { ...task, ...(call.body as object) } };
      }
      return undefined;
    },
  });
}

/** The titles of the rows, top to bottom. */
const rows = () =>
  within(screen.getByRole("table"))
    .getAllByRole("rowheader")
    .map((cell) => cell.textContent);
/** The names of the columns as they stand on the screen. */
const heads = () =>
  within(screen.getByRole("table"))
    .getAllByRole("columnheader")
    .map((cell) => cell.querySelector("[data-head-label]")?.textContent ?? cell.textContent);

afterEach(() => {
  window.localStorage.clear();
});

describe("the table of a project (C6)", () => {
  it("is the third look of the switch and shows the tasks in the order of the board", async () => {
    const user = userEvent.setup();
    tableApi();
    const { router } = renderApp(`/projects/${project.id}`);
    const views = await screen.findByRole("radiogroup", { name: "Ansicht" });
    await user.click(within(views).getByRole("radio", { name: "Tabelle" }));
    expect(router.state.location.search).toBe("?ansicht=tabelle");
    await screen.findByRole("table");
    expect(rows()).toEqual(["Firewall prüfen", "Akkus bestellen", "Zertifikat verlängern"]);
    expect(heads()).toEqual([
      "Erledigt",
      "Titel",
      "Spalte",
      "Zuständig",
      "Fälligkeit",
      "Priorität",
      "Labels",
    ]);
    const akkus = screen.getByRole("row", { name: /Akkus bestellen/ });
    expect(within(akkus).getByText("Offen")).toBeInTheDocument();
    expect(within(akkus).getByText("Max Steiner")).toBeInTheDocument();
    expect(within(akkus).getByText("Hoch")).toBeInTheDocument();
  });

  it("sorts by a click on the head: up, down, back to the board's order", async () => {
    const user = userEvent.setup();
    tableApi();
    const { router } = renderApp(`/projects/${project.id}?ansicht=tabelle`);
    await screen.findByRole("table");
    const title = screen.getByRole("columnheader", { name: /^Titel/ });
    await user.click(within(title).getByRole("button"));
    expect(title).toHaveAttribute("aria-sort", "ascending");
    expect(rows()).toEqual(["Akkus bestellen", "Firewall prüfen", "Zertifikat verlängern"]);
    expect(router.state.location.search).toBe("?ansicht=tabelle&sortierung=titel&richtung=auf");
    await user.click(within(title).getByRole("button"));
    expect(title).toHaveAttribute("aria-sort", "descending");
    expect(within(title).getByRole("button")).toHaveAccessibleName("Titel, absteigend sortiert");
    expect(rows()).toEqual(["Zertifikat verlängern", "Firewall prüfen", "Akkus bestellen"]);
    await user.click(within(title).getByRole("button"));
    expect(title).toHaveAttribute("aria-sort", "none");
    expect(rows()).toEqual(["Firewall prüfen", "Akkus bestellen", "Zertifikat verlängern"]);
    expect(router.state.location.search).toBe("?ansicht=tabelle");
  });

  it("shows and hides columns, and keeps the choice in this browser", async () => {
    const user = userEvent.setup();
    tableApi();
    const { unmount } = renderApp(`/projects/${project.id}?ansicht=tabelle`);
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Spalten" }));
    const menu = await screen.findByRole("menu", { name: "Spalten" });
    await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Labels" }));
    await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Kommentare" }));
    // The menu stays open for the next choice.
    expect(within(menu).getByRole("menuitemcheckbox", { name: "Kommentare" })).toBeChecked();
    await user.keyboard("{Escape}");
    expect(heads()).not.toContain("Labels");
    expect(heads()).toContain("Kommentare");
    const firewall = screen.getByRole("row", { name: /Firewall prüfen/ });
    expect(within(firewall).getByText("3 Kommentare")).toBeInTheDocument();
    unmount();

    renderApp(`/projects/${project.id}?ansicht=tabelle`);
    await screen.findByRole("table");
    expect(heads()).toContain("Kommentare");
    expect(heads()).not.toContain("Labels");
  });

  it("shows estimate and time spent in words, with their sum below (A16)", async () => {
    window.localStorage.setItem(
      "hakerl:table-columns:v1",
      JSON.stringify(["column", "estimate", "logged"]),
    );
    mockApi({
      handler: (call) => {
        if (call.method !== "GET") return undefined;
        if (call.path === "/projects") return { body: [project] };
        if (call.path === `/projects/${project.id}`) return { body: project };
        if (call.path === `/projects/${project.id}/board`) {
          return {
            body: {
              ...board,
              tasks: board.tasks.map((entry, index) => ({
                ...entry,
                estimateMinutes: index === 2 ? null : 90,
                loggedMinutes: index * 45,
              })),
            },
          };
        }
        return undefined;
      },
    });
    renderApp(`/projects/${project.id}?ansicht=tabelle`);
    const table = await screen.findByRole("table");
    expect(heads()).toEqual(["Titel", "Spalte", "Schätzung", "Erfasst"]);
    const akkus = within(table).getByRole("row", { name: /Akkus bestellen/ });
    expect(akkus).toHaveTextContent("1 Std. 30 Min.45 Min.");
    const sum = within(table).getByRole("row", { name: /^Summe/ });
    expect(sum).toHaveTextContent("Summe3 Std.2 Std. 15 Min.");
  });

  it("shows own fields as columns, sorts them and adds up numbers (A15)", async () => {
    const user = userEvent.setup();
    const fields: ProjectFieldInfo[] = [
      {
        id: ID(41),
        name: "Phase",
        kind: "CHOICE",
        options: [
          { id: ID(51), name: "Planung" },
          { id: ID(52), name: "Bau" },
        ],
        used: 2,
      },
      { id: ID(42), name: "Stunden", kind: "NUMBER", options: [], used: 2 },
    ];
    const values: Record<string, Record<string, string | number>> = {
      [ID(21)]: { [ID(41)]: ID(52), [ID(42)]: 1.5 },
      [ID(22)]: { [ID(41)]: ID(51), [ID(42)]: 2.25 },
    };
    mockApi({
      handler: (call) => {
        if (call.method !== "GET") return undefined;
        if (call.path === "/projects") return { body: [project] };
        if (call.path === `/projects/${project.id}`) return { body: project };
        if (call.path === `/projects/${project.id}/fields`) return { body: fields };
        if (call.path === `/projects/${project.id}/board`) {
          return {
            body: {
              ...board,
              tasks: board.tasks.map((entry) => ({ ...entry, fields: values[entry.id] ?? {} })),
            },
          };
        }
        return undefined;
      },
    });
    renderApp(`/projects/${project.id}?ansicht=tabelle`);
    const table = await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Spalten" }));
    const menu = await screen.findByRole("menu", { name: "Spalten" });
    expect(within(menu).getByText("Eigene Felder")).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Stunden" }));
    await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Phase" }));
    await user.keyboard("{Escape}");
    // The fields stand after the fixed columns, in the order of the project.
    expect(heads().slice(-2)).toEqual(["Phase", "Stunden"]);
    const firewall = within(table).getByRole("row", { name: /Firewall prüfen/ });
    expect(firewall).toHaveTextContent("Bau1,5");
    expect(within(table).getByRole("row", { name: /^Summe/ })).toHaveTextContent("Summe3,75");

    // A choice sorts in the order of its values: "Planung" before "Bau".
    await user.click(within(table).getByRole("button", { name: "Phase" }));
    expect(rows()).toEqual([
      "Akkus bestellen",
      "Firewall prüfen",
      "Zertifikat verlängern",
      "Summe",
    ]);
  });

  it("checks a task off from its row, and moves between titles with the arrow keys", async () => {
    const user = userEvent.setup();
    const { calls } = tableApi();
    renderApp(`/projects/${project.id}?ansicht=tabelle`);
    await screen.findByRole("table");
    await user.click(screen.getByRole("checkbox", { name: "Erledigt: Akkus bestellen" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PATCH",
        path: `/tasks/${ID(22)}`,
        body: { done: true },
      });
    });
    const first = screen.getByRole("link", { name: "Firewall prüfen" });
    first.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("link", { name: "Akkus bestellen" })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(first).toHaveFocus();
  });

  it("hides what the filter hides, and lets readers only read", async () => {
    tableApi({ project: { role: "READ" } });
    renderApp(`/projects/${project.id}?ansicht=tabelle&person=${max.id}`);
    await screen.findByRole("table");
    expect(rows()).toEqual(["Akkus bestellen"]);
    expect(screen.getByRole("checkbox", { name: "Erledigt: Akkus bestellen" })).toBeDisabled();
  });

  it("is not there for a list, which keeps its list", async () => {
    tableApi({ project: { kind: "LIST" } });
    renderApp(`/projects/${project.id}?ansicht=tabelle`);
    await screen.findByText("Firewall prüfen");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Ansicht" })).not.toBeInTheDocument();
  });
});
