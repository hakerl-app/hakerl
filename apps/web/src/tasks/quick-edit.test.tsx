import {
  addDays,
  type BoardInfo,
  type ProjectDetails,
  type ProjectRole,
  type TaskSummary,
} from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

// "Schnell ändern" (V68): what changes most often, from the card or the row, without opening
// the task.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const day = new Intl.DateTimeFormat("sv-SE", { timeZone: TEST_USER.timezone }).format(new Date());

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

const task: TaskSummary = {
  id: ID(21),
  projectId: project.id,
  columnId: ID(11),
  title: "Firewall prüfen",
  done: false,
  position: 0,
  dueDate: null,
  dueAt: null,
  priority: "NONE",
  starred: false,
  assignees: [anna],
  labels: [],
  subtaskCount: 0,
  subtaskDoneCount: 0,
  attachmentCount: 0,
  commentCount: 0,
  archivedAt: null,
  recurring: false,
  customer: null,
};

function api(extra: Partial<TaskSummary> = {}, role: ProjectRole = "OWNER") {
  let board: BoardInfo = {
    columns: [
      { id: ID(11), name: "Offen", position: 0, done: false },
      { id: ID(12), name: "In Arbeit", position: 1, done: false },
    ],
    tasks: [{ ...task, ...extra }],
  };
  const mocked = mockApi({
    handler: (call) => {
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [{ ...project, role }] };
        if (call.path === `/projects/${project.id}`) return { body: { ...project, role } };
        if (call.path === `/projects/${project.id}/board`) return { body: board };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
        return undefined;
      }
      if (call.method === "PATCH" && call.path === `/tasks/${task.id}`) {
        const { due, columnId, priority, starred } = call.body as {
          due?: { date: string } | null;
          columnId?: string;
          priority?: TaskSummary["priority"];
          starred?: boolean;
        };
        const [before = task] = board.tasks;
        const after: TaskSummary = {
          ...before,
          ...(due === undefined ? {} : { dueDate: due?.date ?? null }),
          ...(columnId ? { columnId } : {}),
          ...(priority ? { priority } : {}),
          ...(starred === undefined ? {} : { starred }),
        };
        board = { ...board, tasks: [after] };
        return { body: { ...after, subtasks: [], attachments: [] } };
      }
      return undefined;
    },
  });
  return {
    changes: () => mocked.calls.filter((call) => call.method === "PATCH").map((call) => call.body),
  };
}

const NAME = "Schnell ändern: Firewall prüfen";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Schnell ändern on a card (V68)", () => {
  it("sets day, priority and star with one click each, and the window stays open", async () => {
    const user = userEvent.setup();
    const { changes } = api();
    renderApp(`/projects/${project.id}`);
    await user.click(await screen.findByRole("button", { name: NAME }));
    const window_ = within(await screen.findByRole("dialog", { name: NAME }));

    await user.click(window_.getByRole("button", { name: "Morgen" }));
    await waitFor(() => {
      expect(window_.getByRole("button", { name: "Morgen" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });
    await user.click(window_.getByRole("radio", { name: "Hoch" }));
    await user.click(window_.getByRole("button", { name: /^Als wichtig markieren/ }));
    await waitFor(() => {
      expect(changes()).toEqual([
        { due: { date: addDays(day, 1), time: null } },
        { priority: "HIGH" },
        { starred: true },
      ]);
    });
    expect(screen.getByRole("dialog", { name: NAME })).toBeInTheDocument();
    // The task itself was not opened.
    expect(screen.queryByRole("textbox", { name: "Titel" })).not.toBeInTheDocument();
  });

  it("puts the card into another column, and the keyboard goes on at the card", async () => {
    const user = userEvent.setup();
    const { changes } = api();
    renderApp(`/projects/${project.id}`);
    await user.click(await screen.findByRole("button", { name: NAME }));
    const window_ = within(await screen.findByRole("dialog", { name: NAME }));
    await choose(user, window_.getByRole("combobox", { name: "Spalte" }), "In Arbeit");
    await waitFor(() => {
      expect(changes()).toEqual([{ columnId: ID(12) }]);
    });
    const column = screen.getByRole("region", { name: "In Arbeit" });
    const moved = await within(column).findByRole("button", { name: NAME });
    await waitFor(() => {
      expect(moved).toHaveFocus();
    });
  });

  it("keeps the time of day, and the start moves along so that it is never after the due day", async () => {
    const user = userEvent.setup();
    const { changes } = api({
      dueDate: addDays(day, 9),
      dueAt: `${addDays(day, 9)}T12:00:00.000Z`,
      startDate: addDays(day, 7),
    });
    renderApp(`/projects/${project.id}`);
    await user.click(await screen.findByRole("button", { name: NAME }));
    const window_ = within(await screen.findByRole("dialog", { name: NAME }));
    await user.click(window_.getByRole("button", { name: "Heute" }));
    await waitFor(() => {
      expect(changes()).toHaveLength(1);
    });
    const [change] = changes() as { due: { date: string; time: string }; start: string }[];
    expect(change?.due.date).toBe(day);
    expect(change?.due.time).toMatch(/^1[34]:00$/);
    expect(change && change.start <= day).toBe(true);
  });

  it("is not there for readers", async () => {
    api({}, "READ");
    renderApp(`/projects/${project.id}`);
    expect(await screen.findByRole("article", { name: "Firewall prüfen" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: NAME })).not.toBeInTheDocument();
  });
});

describe("Schnell ändern in a row on a phone (V68)", () => {
  it("offers today and tomorrow in the menu, and the whole window as a sheet", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("width <"),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const user = userEvent.setup();
    const { changes } = api();
    renderApp(`/projects/${project.id}?ansicht=liste`);
    const menu = await screen.findByRole("button", { name: "Menü der Aufgabe: Firewall prüfen" });
    await user.click(menu);
    await user.click(await screen.findByRole("menuitem", { name: "Heute fällig" }));
    await waitFor(() => {
      expect(changes()).toEqual([{ due: { date: day, time: null } }]);
    });
    // Due today already: the menu does not offer it again.
    await waitFor(async () => {
      if (!screen.queryByRole("menu")) await user.click(menu);
      expect(screen.queryByRole("menuitem", { name: "Heute fällig" })).not.toBeInTheDocument();
    });
    await user.click(await screen.findByRole("menuitem", { name: "Schnell ändern" }));
    const sheet = await screen.findByRole("dialog", { name: NAME });
    // For a moment after a tap in a menu the next click counts as its echo (V54).
    await new Promise((resolve) => setTimeout(resolve, 450));
    await user.click(within(sheet).getByRole("radio", { name: "Mittel" }));
    await waitFor(() => {
      expect(changes()[1]).toEqual({ priority: "MEDIUM" });
    });
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(menu).toHaveFocus();
    });
  });
});

describe("a column is renamed by a click on its name (V68)", () => {
  it("turns the name into a field", async () => {
    const user = userEvent.setup();
    api();
    renderApp(`/projects/${project.id}`);
    const column = await screen.findByRole("region", { name: "Offen" });
    await user.click(within(column).getByRole("button", { name: "Offen" }));
    expect(await within(column).findByRole("textbox")).toHaveValue("Offen");
  });
});
