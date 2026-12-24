import type { BoardInfo, ProjectDetails, TaskSummary, ViewTask } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

// The colour of a project in the interface (C15, plan step 7): the sign in the
// sidebar and on the overview, the stripe of a card, the dot in a row across projects, and the
// choice in the settings and for a new project. Next to the colour always stands the name.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000002${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };

const blue: ProjectDetails = {
  id: ID(1),
  name: "Kunden-Onboarding",
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  color: "blau",
  shares: [],
};
const plain: ProjectDetails = { ...blue, id: ID(2), name: "Einkauf", kind: "LIST", color: null };

const task = (n: number, project: ProjectDetails): TaskSummary => ({
  id: ID(10 + n),
  projectId: project.id,
  columnId: ID(30),
  title: `Aufgabe ${String(n)}`,
  done: false,
  position: n,
  dueDate: "2026-12-10",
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
});
const board: BoardInfo = {
  columns: [
    { id: ID(30), name: "Offen", position: 0, done: false },
    { id: ID(31), name: "Erledigt", position: 1, done: true },
  ],
  tasks: [task(1, blue)],
};
const planned: ViewTask[] = [
  { ...task(1, blue), projectName: blue.name, projectColor: "blau", role: "OWNER" },
  { ...task(2, plain), projectName: plain.name, projectColor: null, role: "OWNER" },
];

function colorApi(role: ProjectDetails["role"] = "OWNER") {
  let current = { ...blue, role };
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [current, plain] };
        if (call.path === `/projects/${blue.id}`) return { body: current };
        if (call.path === `/projects/${blue.id}/board`) return { body: board };
        if (call.path === "/views/planned") return { body: planned };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
        return undefined;
      }
      if (call.method === "PATCH" && call.path === `/projects/${blue.id}`) {
        current = { ...current, ...(call.body as Partial<ProjectDetails>) };
        return { body: current };
      }
      if (call.method === "POST" && call.path === "/projects") {
        return { status: 201, body: { ...plain, id: ID(3), ...(call.body as object) } };
      }
      return undefined;
    },
  });
}

describe("the colour of a project in the interface (C15)", () => {
  it("colours the sign of the project in the sidebar; one without a colour keeps that of the row", async () => {
    colorApi();
    renderApp("/");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    const link = await within(nav).findByRole("link", { name: /Kunden-Onboarding/ });
    expect(link.querySelector("svg")).toHaveClass("text-label-blau-foreground");
    const list = within(nav).getByRole("link", { name: /Einkauf/ });
    expect(list.querySelector("svg")?.getAttribute("class")).not.toMatch(/text-label-/);
  });

  it("gives every card of the board a stripe in the colour of the project", async () => {
    colorApi();
    renderApp(`/projects/${blue.id}`);
    const card = await screen.findByRole("article", { name: "Aufgabe 1" });
    const stripe = card.closest("li")?.querySelector("[data-card-stripe]");
    expect(stripe).toHaveAttribute("data-card-stripe", "blau");
    expect(stripe).toHaveClass("bg-label-blau-foreground", "w-1");
  });

  it("puts a dot in the colour before the name of the project in a row across projects", async () => {
    colorApi();
    renderApp("/planned");
    const first = (await screen.findByText("Aufgabe 1")).closest<HTMLElement>("[data-task-row]");
    const second = screen.getByText("Aufgabe 2").closest<HTMLElement>("[data-task-row]");
    if (!first || !second) throw new Error("no rows");
    expect(within(first).getByText("Kunden-Onboarding")).toBeVisible();
    expect(first.querySelector("[data-project-dot]")).toHaveClass("bg-label-blau-foreground");
    // Without a colour: the name alone.
    expect(within(second).getByText("Einkauf")).toBeVisible();
    expect(second.querySelector("[data-project-dot]")).toBeNull();
  });

  it("is chosen in the settings of the project, with „Keine“ and the four colours, each with its dot", async () => {
    const user = userEvent.setup();
    const { calls } = colorApi();
    renderApp(`/projects/${blue.id}/settings`);
    const select = await screen.findByLabelText("Farbe");
    await user.click(select);
    const list = await screen.findByRole("listbox");
    const rows = within(list).getAllByRole("option");
    expect(rows.map((row) => row.textContent)).toEqual([
      "Keine",
      "Blau",
      "Grün",
      "Bernstein",
      "Violett",
    ]);
    // No red: it stays for danger.
    expect(
      rows
        .slice(1)
        .map((row) => row.querySelector("[data-color-dot]")?.getAttribute("data-color-dot")),
    ).toEqual(["blau", "gruen", "bernstein", "violett"]);
    await user.keyboard("{Escape}");

    await choose(user, select, "Violett");
    await choose(user, select, "Keine");
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PATCH")).toEqual([
        { method: "PATCH", path: `/projects/${blue.id}`, body: { color: "violett" } },
        { method: "PATCH", path: `/projects/${blue.id}`, body: { color: null } },
      ]);
    });
  });

  it("is only shown to a reader, with its name", async () => {
    colorApi("READ");
    renderApp(`/projects/${blue.id}/settings`);
    const line = await screen.findByText(/^Farbe:/);
    expect(line).toHaveTextContent("Farbe: Blau");
    expect(line.querySelector("[data-color-dot]")).toHaveAttribute("data-color-dot", "blau");
    expect(screen.queryByLabelText("Farbe")).toBeNull();
  });

  it("can be chosen for a new project", async () => {
    const user = userEvent.setup();
    const { calls } = colorApi();
    renderApp("/projects/new");
    await user.type(await screen.findByLabelText("Name des Projekts"), "Website");
    await choose(user, screen.getByLabelText("Farbe"), "Grün");
    await user.click(screen.getByRole("button", { name: "Projekt anlegen" }));
    await waitFor(() => {
      expect(
        calls.find((call) => call.method === "POST" && call.path === "/projects")?.body,
      ).toMatchObject({
        name: "Website",
        color: "gruen",
      });
    });
  });
});
