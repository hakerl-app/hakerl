import type { BoardInfo, ColumnInfo, ProjectDetails, TaskSummary } from "@hakerl/shared";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// The calendar of a project (C7) in the interface: the month and the week on the data of the
// board, the period in the address, the days by keyboard, and the tasks without due date.
// The tasks lie in January 2030, far from today: the calendar is opened at that month.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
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
const open: ColumnInfo = { id: ID(11), name: "Offen", position: 0, done: false };
const work: ColumnInfo = { id: ID(12), name: "In Arbeit", position: 1, done: false };
const card = (n: number, title: string, extra: Partial<TaskSummary> = {}): TaskSummary => ({
  id: ID(n),
  projectId: project.id,
  columnId: open.id,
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
  ...extra,
});
const board: BoardInfo = {
  columns: [open, work],
  tasks: [
    card(21, "Firewall prüfen", { dueDate: "2030-01-15" }),
    // 08:30 in Vienna (UTC+1 in January).
    card(22, "Akkus bestellen", { dueDate: "2030-01-15", dueAt: "2030-01-15T07:30:00.000Z" }),
    card(23, "Zertifikat verlängern", { dueDate: "2030-01-15", done: true }),
    card(24, "Switch tauschen", { dueDate: "2030-01-15" }),
    card(25, "Bericht schreiben", { dueDate: "2030-01-31", columnId: work.id }),
    card(26, "Irgendwann"),
  ],
};

function calendarApi() {
  return mockApi({
    handler: (call) => {
      if (call.method !== "GET") return undefined;
      if (call.path === "/projects") return { body: [project] };
      if (call.path === `/projects/${project.id}`) return { body: project };
      if (call.path === `/projects/${project.id}/board`) return { body: board };
      if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
        return { body: [] };
      }
      return undefined;
    },
  });
}

describe("the calendar of a project (C7)", () => {
  it("is the fourth look of the switch and opens at the month of today", async () => {
    const user = userEvent.setup();
    calendarApi();
    const { router } = renderApp(`/projects/${project.id}`);
    const views = await screen.findByRole("radiogroup", { name: "Ansicht" });
    await user.click(within(views).getByRole("radio", { name: "Kalender" }));
    expect(router.state.location.search).toBe("?ansicht=kalender");
    const grid = await screen.findByRole("grid");
    // Today is marked for screen readers too.
    expect(within(grid).getByRole("button", { current: "date" })).toBeInTheDocument();
  });

  it("puts each task on its day, a time first, and says how many there are", async () => {
    const user = userEvent.setup();
    calendarApi();
    renderApp(`/projects/${project.id}?ansicht=kalender&monat=2030-01`);
    const grid = await screen.findByRole("grid", { name: "Januar 2030" });
    // Five weeks from Monday, 31 December 2029.
    expect(within(grid).getAllByRole("row")).toHaveLength(6);
    const day = within(grid).getByRole("button", {
      name: "Dienstag, 15. Januar 2030, 4 Aufgaben",
    });
    // Three titles and how many more: text of the day, which opens as one control.
    expect(day).toHaveTextContent("08:30Akkus bestellen");
    expect(day).toHaveTextContent("+ 1 weitere");
    await user.click(day);
    const list = await screen.findByRole("dialog", { name: "Dienstag, 15. Januar 2030" });
    expect(
      within(list)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "08:30Akkus bestellen",
      "Firewall prüfen",
      "Zertifikat verlängern, erledigt",
      "Switch tauschen",
    ]);
    // Keys in the list stay in the list: they do not walk the days of the grid behind it.
    const [first] = within(list).getAllByRole("link");
    first?.focus();
    await user.keyboard("{ArrowDown}{PageDown}");
    expect(first).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Dienstag, 15. Januar 2030" })).toBeInTheDocument();
    expect(screen.getByRole("grid", { name: "Januar 2030" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(day).toHaveFocus();
    // Without a due date: below the grid.
    const undated = screen.getByRole("region", { name: /^Ohne Fälligkeit/ });
    expect(within(undated).getByRole("link", { name: "Irgendwann" })).toBeInTheDocument();
  });

  it("walks through the days with the arrow keys and through the months with the page keys", async () => {
    const user = userEvent.setup();
    calendarApi();
    const { router } = renderApp(`/projects/${project.id}?ansicht=kalender&monat=2030-01`);
    const grid = await screen.findByRole("grid", { name: "Januar 2030" });
    within(grid)
      .getByRole("button", { name: /^Dienstag, 15\. Januar 2030/ })
      .focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: /^Mittwoch, 16\. Januar 2030/ })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: /^Mittwoch, 23\. Januar 2030/ })).toHaveFocus();
    await user.keyboard("{PageDown}");
    expect(await screen.findByRole("grid", { name: "Februar 2030" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Samstag, 23\. Februar 2030/ })).toHaveFocus();
    expect(router.state.location.search).toBe("?ansicht=kalender&monat=2030-02");
    // One Tab stop for the whole grid: the day the keyboard stands on.
    expect(
      within(screen.getByRole("grid"))
        .getAllByRole("button")
        .filter((day) => day.tabIndex === 0),
    ).toHaveLength(1);
  });

  it("goes back and forth by months, to today, and shows a week with every task", async () => {
    const user = userEvent.setup();
    calendarApi();
    const { router } = renderApp(`/projects/${project.id}?ansicht=kalender&monat=2030-01`);
    await screen.findByRole("grid", { name: "Januar 2030" });
    await user.click(screen.getByRole("button", { name: "Nächster Monat" }));
    expect(await screen.findByRole("grid", { name: "Februar 2030" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Voriger Monat" }));
    await screen.findByRole("grid", { name: "Januar 2030" });

    await user.click(screen.getByRole("radio", { name: "Woche" }));
    // From a month that is not today's: its first week.
    expect(router.state.location.search).toBe("?ansicht=kalender&woche=2029-12-31");
    await user.click(screen.getByRole("button", { name: "Nächste Woche" }));
    expect(router.state.location.search).toBe("?ansicht=kalender&woche=2030-01-07");
    await user.click(screen.getByRole("button", { name: "Nächste Woche" }));
    const week = await screen.findByRole("grid", { name: "14.–20. Jan. 2030" });
    // The week lists every task of a day as a link.
    expect(within(week).getByRole("link", { name: "Switch tauschen" })).toBeInTheDocument();
    expect(within(week).getAllByRole("link")).toHaveLength(4);

    await user.click(screen.getByRole("button", { name: "Heute" }));
    expect(router.state.location.search).toMatch(/^\?ansicht=kalender&woche=\d{4}-\d{2}-\d{2}$/);
    expect(screen.getByRole("button", { current: "date" })).toBeInTheDocument();
  });

  it("hides what the filter hides", async () => {
    calendarApi();
    renderApp(`/projects/${project.id}?ansicht=kalender&monat=2030-01&prio=HIGH`);
    const grid = await screen.findByRole("grid", { name: "Januar 2030" });
    expect(
      within(grid).getByRole("button", { name: "Dienstag, 15. Januar 2030, 0 Aufgaben" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Jede Aufgabe hat eine Fälligkeit.")).toBeInTheDocument();
  });
});
