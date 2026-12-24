import type { BoardInfo, ProjectInfo, TaskDetails } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

// A task in further projects (A17) in the task view: the row "Auch in" with links, taking the
// task out of one, putting it into one more; the menu without the task's own project. The
// rules themselves: apps/api/test/placements.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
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
  color: null,
  ...extra,
});
const home = project(5, "Kunden-Onboarding");
const sales = project(10, "Vertrieb", { color: "gruen" });
const tech = project(11, "Technik");
const readOnly = project(12, "Nur lesen", { role: "READ" });
const task: TaskDetails = {
  id: ID(7),
  projectId: home.id,
  columnId: ID(6),
  title: "Router tauschen",
  description: "",
  done: false,
  doneAt: null,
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
  subtasks: [],
  attachments: [],
  recurrence: null,
  nextTask: null,
  customer: null,
  customerInherited: true,
  projectArchived: false,
  creator: anna,
  createdAt: "2026-11-25T09:00:00.000Z",
  updatedAt: "2026-11-25T09:00:00.000Z",
  projectName: home.name,
  role: "OWNER",
  alsoIn: [{ id: sales.id, name: sales.name, color: "gruen" }],
};
const techBoard: BoardInfo = {
  columns: [
    { id: ID(21), name: "Offen", position: 0, done: false },
    { id: ID(22), name: "In Arbeit", position: 1, done: false },
    { id: ID(23), name: "Erledigt", position: 2, done: true },
  ],
  tasks: [],
};

function alsoInApi(start: Partial<TaskDetails> = {}) {
  let stored: TaskDetails = { ...task, ...start };
  return mockApi({
    handler: (call: MockCall) => {
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [home, sales, tech, readOnly] };
        if (call.path === `/tasks/${task.id}`) return { body: stored };
        if (call.path === `/projects/${tech.id}/board`) return { body: techBoard };
        if (call.path === `/projects/${sales.id}/fields`) {
          return {
            body: [{ id: ID(31), name: "Stufe", kind: "TEXT", options: [], used: 1 }],
          };
        }
        if (call.path.endsWith("/board")) return { body: { columns: [], tasks: [] } };
        return undefined;
      }
      if (call.method === "DELETE" && call.path.startsWith(`/tasks/${task.id}/projects/`)) {
        const gone = call.path.split("/").at(-1);
        stored = {
          ...stored,
          alsoIn: (stored.alsoIn ?? []).filter((place) => place.id !== gone),
        };
        return { status: 204 };
      }
      if (call.method === "POST" && call.path === `/tasks/${task.id}/projects`) {
        stored = {
          ...stored,
          alsoIn: [...(stored.alsoIn ?? []), { id: tech.id, name: tech.name, color: null }],
        };
        return { status: 201, body: stored };
      }
      return undefined;
    },
  });
}

describe("a task in further projects (A17)", () => {
  it("names them in the row 'Auch in', leads there and takes the task out of one", async () => {
    const user = userEvent.setup();
    const { calls } = alsoInApi();
    renderApp(`/tasks/${task.id}`);
    const row = await screen.findByRole("button", { name: /^Auch in/ });
    expect(row).toHaveTextContent("Vertrieb");
    await user.click(row);
    const popup = await screen.findByRole("dialog", { name: "Auch in" });
    expect(within(popup).getByRole("link", { name: "Vertrieb" })).toHaveAttribute(
      "href",
      `/projects/${sales.id}`,
    );
    await user.click(within(popup).getByRole("button", { name: "Aus Vertrieb entfernen" }));
    await waitFor(() => {
      expect(
        calls.some(
          (call) =>
            call.method === "DELETE" && call.path === `/tasks/${task.id}/projects/${sales.id}`,
        ),
      ).toBe(true);
    });
  });

  it("shows the fields of a further project with the name of the project", async () => {
    alsoInApi({ fields: { [ID(31)]: "Angebot" } });
    renderApp(`/tasks/${task.id}`);
    expect(await screen.findByRole("button", { name: /^Stufe \(Vertrieb\)/ })).toHaveTextContent(
      "Angebot",
    );
  });

  it("puts the task into one more project it may edit, in a column it chooses", async () => {
    const user = userEvent.setup();
    const { calls } = alsoInApi({ alsoIn: [] });
    renderApp(`/tasks/${task.id}`);
    await user.click(await screen.findByRole("button", { name: "Mehr hinzufügen" }));
    await user.click(await screen.findByRole("button", { name: "Weiteres Projekt hinzufügen" }));
    const popup = await screen.findByRole("dialog", { name: "Auch in" });
    const choice = within(popup).getByRole("combobox", { name: "Projekt" });
    // Offered: projects the user edits, not its own one and not one to read only.
    await user.click(choice);
    const list = await screen.findByRole("listbox");
    expect(
      within(list)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Vertrieb", "Technik"]);
    await user.keyboard("{Escape}");
    await choose(user, choice, "Technik");
    // The first open column is chosen; the done column is not offered for an open task.
    const column = await within(popup).findByRole("combobox", { name: "Spalte" });
    expect(column).toHaveAttribute("data-value", ID(21));
    await choose(user, column, "In Arbeit");
    await user.click(within(popup).getByRole("button", { name: "Hinzufügen" }));
    await waitFor(() => {
      expect(
        calls.find((call) => call.method === "POST" && call.path === `/tasks/${task.id}/projects`)
          ?.body,
      ).toEqual({ projectId: tech.id, columnId: ID(22) });
    });
  });

  it("offers no trash to somebody who edits the task only through a further project", async () => {
    const user = userEvent.setup();
    const { calls } = alsoInApi({
      projectId: sales.id,
      projectName: sales.name,
      homeRole: null,
      alsoIn: [],
    });
    renderApp(`/tasks/${task.id}`);
    await user.click(await screen.findByRole("button", { name: "Menü der Aufgabe" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: "In den Papierkorb" })).toBeNull();
    await user.click(within(menu).getByRole("menuitem", { name: "Aus diesem Projekt entfernen" }));
    await waitFor(() => {
      expect(
        calls.some(
          (call) =>
            call.method === "DELETE" && call.path === `/tasks/${task.id}/projects/${sales.id}`,
        ),
      ).toBe(true);
    });
  });
});
