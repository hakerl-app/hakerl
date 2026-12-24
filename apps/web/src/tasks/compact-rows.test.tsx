import type { BoardInfo, MyDayInfo, ProjectInfo, TaskSummary, ViewTask } from "@hakerl/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockApi, TEST_INBOX, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// V54: on a phone (or under a finger) a row of a list has the check on the left and one
// symbol on the right, the menu "…". The handle, the star, "Verschieben" and "Aus Mein Tag
// entfernen" stand in that menu; the title has two lines. A swipe to the left opens the menu.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };

const task = (n: number, title: string, extra: Partial<TaskSummary> = {}): TaskSummary => ({
  id: ID(n),
  projectId: TEST_INBOX.id,
  columnId: ID(60),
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
const view = (n: number, title: string): ViewTask => ({
  ...task(n, title, { projectId: ID(50) }),
  projectName: "Kunden-Onboarding",
  role: "OWNER",
});

const asPhone = () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("width <"),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
};

afterEach(() => {
  vi.unstubAllGlobals();
});

const project: ProjectInfo = {
  id: ID(50),
  name: "Kunden-Onboarding",
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  parentId: null,
};

describe("a row of „Mein Tag“ on a phone (V54)", () => {
  const info: MyDayInfo = {
    day: "2026-11-25",
    tasks: [
      view(1, "Neuen Mitarbeiter anlegen und alle Zugänge einrichten"),
      view(2, "Rückruf Steuerberatung wegen der Jahresabrechnung"),
    ],
    suggestions: [],
    schedule: [],
  };

  function myDayApi() {
    let current = info;
    return mockApi({
      handler: (call) => {
        if (call.path === "/my-day" && call.method === "GET") return { body: current };
        if (call.method === "DELETE" && call.path.startsWith("/my-day/")) {
          current = {
            ...current,
            tasks: current.tasks.filter((entry) => !call.path.endsWith(entry.id)),
          };
          return { body: current };
        }
        if (call.method === "PUT" && call.path === "/my-day/order") {
          const { taskIds } = call.body as { taskIds: string[] };
          current = {
            ...current,
            tasks: taskIds.flatMap((id) => current.tasks.filter((entry) => entry.id === id)),
          };
          return { body: current };
        }
        if (call.method === "GET" && call.path === "/projects") return { body: [project] };
        return undefined;
      },
    });
  }

  it("has the check and one menu; the handle, the star and the cross are in the menu", async () => {
    asPhone();
    const user = userEvent.setup();
    const { calls } = myDayApi();
    renderApp("/my-day");
    const today = await screen.findByRole("region", { name: "Heute" });
    const [first] = within(today).getAllByRole("listitem");
    if (!first) throw new Error("No row");
    // Nothing but the check, the title and one menu stands in the row.
    expect(
      within(first)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Menü der Aufgabe: Neuen Mitarbeiter anlegen und alle Zugänge einrichten"]);
    expect(within(first).getByRole("checkbox")).toBeInTheDocument();
    // The title is not cut after a few characters: two lines first.
    expect(
      within(first).getByText("Neuen Mitarbeiter anlegen und alle Zugänge einrichten"),
    ).toHaveClass("name-wrap");

    await user.click(within(first).getByRole("button", { name: /^Menü der Aufgabe/ }));
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Heute fällig",
      "Morgen fällig",
      "Schnell ändern",
      "Als wichtig markieren",
      "Nach unten",
      "Aus „Mein Tag“ entfernen",
    ]);
    await user.click(within(menu).getByRole("menuitem", { name: "Nach unten" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PUT",
        path: "/my-day/order",
        body: { taskIds: [ID(2), ID(1)] },
      });
    });
  });

  it("takes a task off the list from the menu, and opens the menu with a swipe to the left", async () => {
    asPhone();
    const user = userEvent.setup();
    const { calls } = myDayApi();
    renderApp("/my-day");
    const today = await screen.findByRole("region", { name: "Heute" });
    const [, second] = within(today).getAllByRole("listitem");
    if (!second) throw new Error("No second row");
    const title = within(second).getByText("Rückruf Steuerberatung wegen der Jahresabrechnung");
    fireEvent.touchStart(title, { touches: [{ clientX: 300, clientY: 100 }] });
    fireEvent.touchEnd(title, { changedTouches: [{ clientX: 200, clientY: 104 }] });
    const menu = await screen.findByRole("menu");
    await user.click(within(menu).getByRole("menuitem", { name: "Aus „Mein Tag“ entfernen" }));
    await waitFor(() => {
      expect(calls).toContainEqual({ method: "DELETE", path: `/my-day/${ID(2)}`, body: undefined });
    });
  });
});

describe("a row of the inbox on a phone (V54)", () => {
  const board: BoardInfo = {
    columns: [{ id: ID(60), name: "Aufgaben", position: 0, done: false }],
    tasks: [task(1, "Rückruf Steuerberatung wegen der Jahresabrechnung"), task(2, "Notiz")],
  };

  it("moves a task to a project from the menu", async () => {
    asPhone();
    const user = userEvent.setup();
    const { calls } = mockApi({
      handler: (call) => {
        if (call.method === "GET" && call.path === `/projects/${TEST_INBOX.id}/board`) {
          return { body: board };
        }
        if (call.method === "GET" && call.path === "/projects") return { body: [project] };
        if (call.method === "PATCH" && call.path === `/tasks/${ID(1)}`) {
          return { body: { ...board.tasks[0], projectId: project.id } };
        }
        return undefined;
      },
    });
    renderApp("/inbox");
    const row = (
      await screen.findByText("Rückruf Steuerberatung wegen der Jahresabrechnung")
    ).closest("li");
    if (!row) throw new Error("No row");
    // No handle, no star, no "Verschieben" in the row: one menu.
    expect(within(row).getAllByRole("button")).toHaveLength(1);
    await user.click(within(row).getByRole("button", { name: /^Menü der Aufgabe/ }));
    const menu = await screen.findByRole("menu");
    // "Verschieben" shows the projects and lists in the same menu; "Zurück" leads back.
    await user.click(within(menu).getByRole("menuitem", { name: "Verschieben" }));
    expect(within(menu).getByRole("menuitem", { name: "Zurück" })).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Kunden-Onboarding" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PATCH",
        path: `/tasks/${ID(1)}`,
        body: { projectId: project.id },
      });
    });
  });
});
