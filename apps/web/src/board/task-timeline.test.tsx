import type { BoardInfo, ColumnInfo, ProjectDetails, TaskSummary } from "@hakerl/shared";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// The timeline of a project (C12) in the interface: the third kind of the calendar, one row
// per dated task grouped by column, bars, a diamond for a milestone, lines for predecessors,
// and everything in words in the link of each row. The tasks lie in January 2030.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const project: ProjectDetails = {
  id: ID(5),
  name: "Website",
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

function timelineApi(board: BoardInfo) {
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

const board: BoardInfo = {
  columns: [open, work],
  tasks: [
    card(21, "Konzept", { startDate: "2030-01-02", dueDate: "2030-01-08", progress: 50 }),
    card(22, "Umsetzung", {
      startDate: "2030-01-06",
      dueDate: "2030-01-20",
      columnId: work.id,
    }),
    card(23, "Livegang", { dueDate: "2030-01-24", milestone: true }),
    card(24, "Irgendwann"),
  ],
  dependencies: [{ fromId: ID(21), toId: ID(22) }],
};

describe("the timeline of a project (C12)", () => {
  it("is the third kind of the calendar, with the month in the address", async () => {
    const user = userEvent.setup();
    timelineApi(board);
    const { router } = renderApp(`/projects/${project.id}?ansicht=kalender&monat=2030-01`);
    const kinds = await screen.findByRole("radiogroup", { name: "Zeitraum" });
    await user.click(within(kinds).getByRole("radio", { name: "Zeitleiste" }));
    expect(router.state.location.search).toBe("?ansicht=kalender&zeitleiste=2030-01");
    expect(await screen.findByRole("region", { name: "Januar 2030" })).toBeInTheDocument();
  });

  it("shows a row per dated task by column, and says period, progress and predecessors", async () => {
    timelineApi(board);
    renderApp(`/projects/${project.id}?ansicht=kalender&zeitleiste=2030-01`);
    const timeline = await screen.findByRole("region", { name: "Januar 2030" });
    const offen = within(timeline).getByRole("region", { name: /^Offen/ });
    expect(
      within(offen)
        .getAllByRole("link")
        .map((link) => link.getAttribute("aria-label")),
    ).toEqual(["Konzept, 2.–8. Jan., 50 %", "Meilenstein: Livegang, 24. Jan."]);
    const arbeit = within(timeline).getByRole("region", { name: /^In Arbeit/ });
    // "Umsetzung" begins before "Konzept" ends: said in words, and the line is dashed.
    expect(within(arbeit).getByRole("link")).toHaveAccessibleName(
      "Umsetzung, 6.–20. Jan., 0 %, wartet auf Konzept, Beginnt vor dem Ende von „Konzept“",
    );
    expect(within(arbeit).getByText("Beginnt vor dem Ende von „Konzept“")).toBeInTheDocument();
    const line = timeline.querySelector(`[data-line="${ID(21)} ${ID(22)}"]`);
    expect(line).toHaveAttribute("stroke-dasharray", "4 3");
    // Without a due date: below, under "Ohne Fälligkeit".
    const undated = screen.getByRole("region", { name: /^Ohne Fälligkeit/ });
    expect(within(undated).getByRole("link", { name: "Irgendwann" })).toBeInTheDocument();
  });

  it("says so when no task has a due date", async () => {
    timelineApi({ columns: [open], tasks: [card(24, "Irgendwann")], dependencies: [] });
    renderApp(`/projects/${project.id}?ansicht=kalender&zeitleiste=2030-01`);
    expect(await screen.findByText(/Keine Aufgabe hat eine Fälligkeit/)).toBeInTheDocument();
  });
});
