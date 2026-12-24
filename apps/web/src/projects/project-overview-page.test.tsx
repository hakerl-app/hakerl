import type { BoardInfo, ProjectDetails, ProjectInfo, TaskSummary } from "@hakerl/shared";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// The overview of a project (C10) in the interface: the numbers, the bars with their words,
// the table, the way to the board with a filter, and the subprojects.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };
const project = (n: number, name: string, extra: Partial<ProjectInfo> = {}): ProjectInfo => ({
  id: ID(n),
  name,
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  parentId: null,
  ...extra,
});
const huber = project(5, "Kunde Huber");
const website = project(6, "Website", { parentId: huber.id });
const task = (n: number, extra: Partial<TaskSummary> = {}): TaskSummary => ({
  id: ID(20 + n),
  projectId: huber.id,
  columnId: ID(11),
  title: `Aufgabe ${String(n)}`,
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
  ...extra,
});
const boards: Record<string, BoardInfo> = {
  [huber.id]: {
    columns: [
      { id: ID(11), name: "Offen", position: 0, done: false },
      { id: ID(12), name: "Erledigt", position: 1, done: true },
    ],
    tasks: [
      task(1, { assignees: [anna], dueDate: "2020-01-01" }),
      task(2, { assignees: [anna, max] }),
      task(3, { assignees: [max], done: true, columnId: ID(12) }),
    ],
  },
  [website.id]: { columns: [], tasks: [task(4)] },
};

function overviewApi(projects = [huber, website]) {
  return mockApi({
    handler: (call) => {
      if (call.method !== "GET") return undefined;
      if (call.path === "/projects") return { body: projects };
      const found = projects.find((entry) => call.path === `/projects/${entry.id}`);
      if (found) return { body: { ...found, shares: [] } satisfies ProjectDetails };
      const board = Object.keys(boards).find((id) => call.path === `/projects/${id}/board`);
      if (board) return { body: boards[board] };
      return undefined;
    },
  });
}

describe("the overview of a project (C10)", () => {
  it("is in the menu of the project and shows the numbers of the board", async () => {
    const user = userEvent.setup();
    overviewApi();
    const { router } = renderApp(`/projects/${huber.id}`);
    await user.click(await screen.findByRole("button", { name: "Menü des Projekts" }));
    await user.click(await screen.findByRole("menuitem", { name: "Übersicht" }));
    expect(router.state.location.pathname).toBe(`/projects/${huber.id}/overview`);
    const totals = await screen.findByText("davon 1 überfällig");
    const group = totals.closest("dl");
    expect(group).toHaveTextContent(
      /^Offen\s*davon 1 überfällig\s*2\s*Erledigt\s*1\s*Überfällig\s*1$/,
    );
  });

  it("adds up estimates and time spent, of all tasks and of the open ones (A16)", async () => {
    const huberBoard = boards[huber.id];
    if (!huberBoard) throw new Error("no board");
    boards[huber.id] = {
      ...huberBoard,
      tasks: huberBoard.tasks.map((entry) => ({
        ...entry,
        estimateMinutes: 60,
        loggedMinutes: entry.done ? 120 : 30,
      })),
    };
    try {
      overviewApi();
      renderApp(`/projects/${huber.id}/overview`);
      const time = await screen.findByRole("region", { name: "Zeit" });
      expect(time).toHaveTextContent(
        /Geschätzt\s*davon bei offenen Aufgaben 2 Std\.\s*3 Std\.\s*Erfasst\s*davon bei offenen Aufgaben 1 Std\.\s*3 Std\./,
      );
    } finally {
      boards[huber.id] = huberBoard;
    }
  });

  it("has no time while no task has any", async () => {
    overviewApi();
    renderApp(`/projects/${huber.id}/overview`);
    await screen.findByText("davon 1 überfällig");
    expect(screen.queryByRole("region", { name: "Zeit" })).toBeNull();
  });

  it("says every bar in words, and has all numbers in a table", async () => {
    const user = userEvent.setup();
    overviewApi();
    renderApp(`/projects/${huber.id}/overview`);
    const people = await screen.findByRole("region", { name: "Je Person" });
    const anna = within(people).getByRole("link", {
      name: "Anna Kern: 2 offen, davon 1 überfällig, 0 erledigt",
    });
    // A bar of a person leads to the board with that person as filter.
    expect(anna).toHaveAttribute("href", `/projects/${huber.id}?person=${TEST_USER.id}`);
    expect(
      within(people).getByRole("link", {
        name: "Max Steiner: 1 offen, davon 0 überfällig, 1 erledigt",
      }),
    ).toBeInTheDocument();
    expect(within(people).getByRole("list", { name: "Legende" })).toHaveTextContent(
      "ÜberfälligOffenErledigt",
    );
    const show = within(people).getByRole("button", { name: "Zahlen als Tabelle" });
    expect(show).toHaveAttribute("aria-expanded", "false");
    await user.click(show);
    const table = within(people).getByRole("table", { name: "Je Person" });
    expect(within(table).getByRole("row", { name: /Max Steiner/ })).toHaveTextContent(
      "Max Steiner1012",
    );
    const columns = screen.getByRole("region", { name: "Je Spalte" });
    expect(
      within(columns).getByText("Offen: 2 offen, davon 1 überfällig, 0 erledigt"),
    ).toBeInTheDocument();
  });

  it("lists the subprojects with their numbers", async () => {
    overviewApi();
    renderApp(`/projects/${huber.id}/overview`);
    const subprojects = await screen.findByRole("region", { name: "Unterprojekte" });
    expect(
      await within(subprojects).findByRole("link", {
        name: /^Website\s*1 offen, davon 0 überfällig, 0 erledigt$/,
      }),
    ).toHaveAttribute("href", `/projects/${website.id}/overview`);
  });
});
