import type { BoardInfo, ColumnInfo, ProjectDetails, TaskSummary } from "@hakerl/shared";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Swimlanes (C8) in the interface: "Gruppieren nach" on the board makes lanes, each with the
// columns and the cards of the lane. The cards move in the browser (e2e/tests/swimlanes.spec.ts).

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
  extra: Partial<TaskSummary> = {},
): TaskSummary => ({
  id: ID(n),
  projectId: project.id,
  columnId: column.id,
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
    card(21, "Firewall prüfen", open, { assignees: [anna] }),
    card(22, "Akkus bestellen", open, { assignees: [anna, max] }),
    card(23, "Zertifikat verlängern", work, { assignees: [max] }),
    card(24, "Notiz", open),
  ],
};

function lanesApi(role: ProjectDetails["role"] = "OWNER") {
  const current = { ...project, role };
  return mockApi({
    handler: (call) => {
      if (call.method !== "GET") return undefined;
      if (call.path === "/projects") return { body: [current] };
      if (call.path === `/projects/${project.id}`) return { body: current };
      if (call.path === `/projects/${project.id}/board`) return { body: board };
      if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
        return { body: [] };
      }
      return undefined;
    },
  });
}

const cardsIn = (lane: HTMLElement, column: string) =>
  within(within(lane).getByRole("region", { name: new RegExp(`^${column},`) }))
    .queryAllByRole("article")
    .map((entry) => entry.getAttribute("aria-label"));

describe("swimlanes on the board (C8)", () => {
  it("puts the cards of each person into a lane, with all columns, a task in each of its lanes", async () => {
    lanesApi();
    renderApp(`/projects/${project.id}?gruppe=person`);
    const lanes = await screen.findAllByRole("group", { name: /^Board der Bahn / });
    expect(lanes.map((lane) => lane.getAttribute("aria-label"))).toEqual([
      "Board der Bahn Anna Kern",
      "Board der Bahn Max Steiner",
      "Board der Bahn Niemand",
    ]);
    const [annas, maxs, nobodys] = lanes as [HTMLElement, HTMLElement, HTMLElement];
    expect(cardsIn(annas, "Offen")).toEqual(["Firewall prüfen", "Akkus bestellen"]);
    expect(cardsIn(annas, "In Arbeit")).toEqual([]);
    expect(cardsIn(maxs, "Offen")).toEqual(["Akkus bestellen"]);
    expect(cardsIn(maxs, "In Arbeit")).toEqual(["Zertifikat verlängern"]);
    expect(cardsIn(nobodys, "Offen")).toEqual(["Notiz"]);
    // Each column says which lane it belongs to, for screen readers.
    expect(within(maxs).getByRole("region", { name: "Offen, Bahn Max Steiner" })).toBeVisible();
    // The heading of a lane with its number of cards.
    expect(screen.getByRole("heading", { name: "Anna Kern" })).toBeInTheDocument();
  });

  it("moves cards in a lane but changes no column and adds no card there", async () => {
    lanesApi();
    renderApp(`/projects/${project.id}?gruppe=priority`);
    await screen.findAllByRole("group", { name: /^Board der Bahn / });
    expect(screen.queryByRole("button", { name: /^Menü der Spalte/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /anlegen$/ })).not.toBeInTheDocument();
    // The handles to move a card are there; the line says how lanes behave.
    expect(screen.getAllByRole("button", { name: /^Karte verschieben: / }).length).toBeGreaterThan(
      0,
    );
    expect(
      screen.getByText(
        "In Bahnen ziehst du Karten nur innerhalb ihrer Bahn. Die Bahn selbst änderst du in der Aufgabe.",
      ),
    ).toBeInTheDocument();
  });

  it("lets readers only look", async () => {
    lanesApi("READ");
    renderApp(`/projects/${project.id}?gruppe=person`);
    await screen.findAllByRole("group", { name: /^Board der Bahn / });
    expect(screen.queryByRole("button", { name: /^Karte verschieben: / })).not.toBeInTheDocument();
  });

  it("shows the board without lanes when grouped by column", async () => {
    lanesApi();
    renderApp(`/projects/${project.id}`);
    expect(await screen.findByRole("group", { name: "Board" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /^Board der Bahn / })).not.toBeInTheDocument();
  });
});
