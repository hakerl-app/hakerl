import {
  type BoardInfo,
  type ColumnInfo,
  NO_FILTER,
  type ProjectDetails,
  type SavedFilterInfo,
  type TaskSummary,
  type ViewTask,
} from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose } from "@/test/select";

import { savedFilterPath, showsSavedFilter } from "./saved-filter-path";

// Saved filters (B7) and favorites (G6) in the interface. The rules (who sees which filter,
// what it finds) are tested in apps/api/test/saved-filters.http.spec.ts.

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
const list: ProjectDetails = { ...project, id: ID(6), name: "Einkauf", kind: "LIST" };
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
    card(21, "Neuen Mitarbeiter anlegen", { priority: "HIGH", assignees: [max] }),
    card(22, "Switch-Tausch vorbereiten"),
  ],
};

const saved = (n: number, name: string, extra: Partial<SavedFilterInfo> = {}): SavedFilterInfo => ({
  id: ID(40 + n),
  name,
  projectId: null,
  projectName: null,
  filter: NO_FILTER,
  grouping: "column",
  view: null,
  pinned: false,
  ...extra,
});
const urgent = saved(1, "Dringend", { filter: { ...NO_FILTER, priority: "HIGH" }, pinned: true });
const maxOnBoard = saved(2, "Max im Onboarding", {
  projectId: project.id,
  projectName: project.name,
  filter: { ...NO_FILTER, person: max.id },
  view: "list",
  pinned: true,
});
const hidden = saved(3, "Altes Projekt", { projectId: ID(9), projectName: null, pinned: true });

const viewTask = (task: TaskSummary, projectName: string): ViewTask => ({
  ...task,
  projectName,
  role: "OWNER",
});

function filtersApi(
  options: {
    filters?: SavedFilterInfo[];
    favorites?: string[];
    found?: ViewTask[];
    extra?: (call: MockCall) => { status?: number; body?: unknown } | undefined;
  } = {},
) {
  let filters = options.filters ?? [];
  let favorites = options.favorites ?? [];
  return mockApi({
    handler: (call) => {
      const custom = options.extra?.(call);
      if (custom) return custom;
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [project, list] };
        if (call.path === `/projects/${project.id}`) return { body: project };
        if (call.path === `/projects/${list.id}`) return { body: list };
        if (call.path === `/projects/${project.id}/board`) return { body: board };
        if (call.path === "/saved-filters") return { body: filters };
        if (call.path === "/favorites") return { body: { projectIds: favorites } };
        if (/^\/saved-filters\/[^/]+\/tasks$/.test(call.path)) return { body: options.found ?? [] };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: call.path === "/directory/users" ? [anna, max] : [] };
        }
        return undefined;
      }
      if (call.path === "/saved-filters" && call.method === "POST") {
        const body = call.body as SavedFilterInfo;
        filters = [
          ...filters,
          {
            ...saved(9, body.name),
            ...body,
            id: ID(49),
            projectName: body.projectId === project.id ? project.name : null,
          },
        ];
        return { status: 201, body: filters };
      }
      if (call.path.startsWith("/saved-filters/") && call.method === "PATCH") {
        const id = call.path.slice("/saved-filters/".length);
        const { position: _position, ...changes } = call.body as Partial<SavedFilterInfo> & {
          position?: number;
        };
        filters = filters.map((entry) => (entry.id === id ? { ...entry, ...changes } : entry));
        return { body: filters };
      }
      if (call.path.startsWith("/saved-filters/") && call.method === "DELETE") {
        const id = call.path.slice("/saved-filters/".length);
        filters = filters.filter((entry) => entry.id !== id);
        return { body: filters };
      }
      const pin = /^\/projects\/([^/]+)\/favorite$/.exec(call.path);
      if (pin?.[1]) {
        const id = pin[1];
        favorites =
          call.method === "PUT"
            ? [...favorites.filter((entry) => entry !== id), id]
            : favorites.filter((entry) => entry !== id);
        return { body: { projectIds: favorites } };
      }
      return undefined;
    },
  });
}

const sidebar = async () => within(await screen.findByRole("navigation", { name: "Hauptmenü" }));

describe("the address of a saved filter (B7)", () => {
  it("opens a filter of a project in that project, one over all projects on its own page", () => {
    expect(savedFilterPath(urgent)).toBe(`/filters/${urgent.id}`);
    expect(savedFilterPath(maxOnBoard)).toBe(
      `/projects/${project.id}?person=${max.id}&ansicht=liste`,
    );
    expect(
      savedFilterPath(
        saved(4, "Gruppiert", {
          projectId: project.id,
          filter: { ...NO_FILTER, due: "overdue", label: "none" },
          grouping: "person",
        }),
      ),
    ).toBe(`/projects/${project.id}?label=none&faellig=overdue&gruppe=person`);
  });

  it("knows the page of a filter whatever the order of the parameters", () => {
    const path = savedFilterPath(maxOnBoard);
    expect(
      showsSavedFilter(path, `/projects/${project.id}`, `?ansicht=liste&person=${max.id}`),
    ).toBe(true);
    expect(showsSavedFilter(path, `/projects/${project.id}`, `?person=${max.id}`)).toBe(false);
    expect(showsSavedFilter(path, `/projects/${list.id}`, `?ansicht=liste&person=${max.id}`)).toBe(
      false,
    );
  });
});

describe("favorites in the sidebar (G6)", () => {
  it("are not there while nothing is pinned", async () => {
    filtersApi();
    renderApp("/my-day");
    expect(await (await sidebar()).findByRole("link", { name: "Einkauf" })).toBeInTheDocument();
    expect((await sidebar()).queryByRole("heading", { name: "Favoriten" })).not.toBeInTheDocument();
  });

  it("show pinned projects first, then pinned filters the user can still use", async () => {
    filtersApi({ favorites: [list.id], filters: [urgent, maxOnBoard, hidden, saved(5, "Lose")] });
    const { router } = renderApp("/my-day");
    const group = within(
      (await (await sidebar()).findByRole("heading", { name: "Favoriten" })).closest("section") ??
        document.body,
    );
    await waitFor(() => {
      expect(group.getAllByRole("link").map((link) => link.textContent)).toEqual([
        "Einkauf",
        "Dringend",
        "Max im Onboarding",
      ]);
    });
    expect(group.getByRole("link", { name: "Dringend" })).toHaveAttribute(
      "href",
      `/filters/${urgent.id}`,
    );
    const user = userEvent.setup();
    await user.click(group.getByRole("link", { name: "Max im Onboarding" }));
    expect(router.state.location.pathname).toBe(`/projects/${project.id}`);
    expect(router.state.location.search).toBe(`?person=${max.id}&ansicht=liste`);
    // The filter is the page shown, not the project row next to it in the favorites.
    expect(group.getByRole("link", { name: "Max im Onboarding" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("are pinned and taken off in the menu of the project", async () => {
    const user = userEvent.setup();
    const { calls } = filtersApi();
    renderApp(`/projects/${project.id}`);
    await user.click(await screen.findByRole("button", { name: "Menü des Projekts" }));
    await user.click(await screen.findByRole("menuitem", { name: "Als Favorit anheften" }));
    await waitFor(() => {
      expect(calls).toContainEqual(
        expect.objectContaining({ method: "PUT", path: `/projects/${project.id}/favorite` }),
      );
    });
    expect(
      await (await sidebar()).findByRole("heading", { name: "Favoriten" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Menü des Projekts" }));
    await user.click(await screen.findByRole("menuitem", { name: "Von Favoriten lösen" }));
    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: "Favoriten" })).not.toBeInTheDocument();
    });
  });
});

describe("saving a filter (B7)", () => {
  it("keeps the filter of a project under a name, for the project or for all", async () => {
    const user = userEvent.setup();
    const { calls } = filtersApi();
    renderApp(`/projects/${project.id}`);
    await user.click(await screen.findByRole("button", { name: "Filter" }));
    const window = within(await screen.findByRole("dialog", { name: "Aufgaben filtern" }));
    // Nothing to save while nothing is chosen.
    expect(window.queryByRole("button", { name: "Filter speichern" })).not.toBeInTheDocument();
    await choose(user, window.getByRole("combobox", { name: "Person" }), "Max Steiner");
    await user.click(window.getByRole("button", { name: "Filter speichern" }));

    const dialog = within(await screen.findByRole("dialog", { name: "Filter speichern" }));
    // A click without a name says at the field what is missing.
    await user.click(dialog.getByRole("button", { name: "Filter speichern" }));
    expect(dialog.getByRole("textbox", { name: "Name" })).toHaveAccessibleDescription(
      "Bitte gib einen Namen ein.",
    );
    await user.type(dialog.getByRole("textbox", { name: "Name" }), "Max");
    expect(dialog.getByRole("checkbox", { name: "Nur für dieses Projekt" })).toBeChecked();
    expect(dialog.getByRole("checkbox", { name: "In der Seitenleiste anheften" })).toBeChecked();
    await user.click(dialog.getByRole("button", { name: "Filter speichern" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Filter speichern" })).not.toBeInTheDocument();
    });
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({
      name: "Max",
      projectId: project.id,
      filter: { ...NO_FILTER, person: max.id },
      grouping: "column",
      view: "board",
      pinned: true,
    });
    expect(await (await sidebar()).findByRole("link", { name: "Max" })).toBeInTheDocument();

    // For all projects: no project and no look.
    await user.click(screen.getByRole("button", { name: /^Filter 1 aktiv$/ }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Aufgaben filtern" })).getByRole("button", {
        name: "Filter speichern",
      }),
    );
    const second = within(await screen.findByRole("dialog", { name: "Filter speichern" }));
    await user.type(second.getByRole("textbox", { name: "Name" }), "Max überall");
    await user.click(second.getByRole("checkbox", { name: "Nur für dieses Projekt" }));
    await user.click(second.getByRole("checkbox", { name: "In der Seitenleiste anheften" }));
    await user.click(second.getByRole("button", { name: "Filter speichern" }));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "POST")).toHaveLength(2);
    });
    expect(calls.filter((call) => call.method === "POST")[1]?.body).toMatchObject({
      name: "Max überall",
      projectId: null,
      view: null,
      pinned: false,
    });
  });

  it("says when a name is taken", async () => {
    const user = userEvent.setup();
    filtersApi({
      extra: (call) =>
        call.method === "POST" && call.path === "/saved-filters"
          ? { status: 409, body: { statusCode: 409, code: "NAME_TAKEN", message: "taken" } }
          : undefined,
    });
    renderApp(`/projects/${project.id}?prio=HIGH`);
    await user.click(await screen.findByRole("button", { name: "Filter 1 aktiv" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Aufgaben filtern" })).getByRole("button", {
        name: "Filter speichern",
      }),
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Filter speichern" }));
    await user.type(dialog.getByRole("textbox", { name: "Name" }), "Dringend");
    await user.click(dialog.getByRole("button", { name: "Filter speichern" }));
    expect(
      await dialog.findByText("Dieser Name oder dieses Kürzel wird schon verwendet."),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Filter speichern" })).toBeInTheDocument();
  });
});

describe("the page of a saved filter (B7)", () => {
  it("lists the open tasks it finds with their projects and says what it filters", async () => {
    filtersApi({
      filters: [urgent],
      found: [viewTask(card(21, "Neuen Mitarbeiter anlegen", { priority: "HIGH" }), project.name)],
    });
    renderApp(`/filters/${urgent.id}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Dringend" })).toBeInTheDocument();
    expect(await screen.findByText("Neuen Mitarbeiter anlegen")).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByText(project.name)).toBeInTheDocument();
    expect(screen.getByText("Priorität: Hoch")).toBeInTheDocument();
  });

  it("says when nothing fits, and when the filter is gone", async () => {
    filtersApi({ filters: [urgent] });
    renderApp(`/filters/${urgent.id}`);
    expect(await screen.findByText("Keine passenden Aufgaben")).toBeInTheDocument();
    filtersApi();
    renderApp(`/filters/${ID(48)}`);
    expect(await screen.findByText("Diesen Filter gibt es nicht.")).toBeInTheDocument();
  });

  it("opens a filter of a project in the project", async () => {
    filtersApi({ filters: [maxOnBoard] });
    const { router } = renderApp(`/filters/${maxOnBoard.id}`);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${project.id}`);
    });
    expect(router.state.location.search).toBe(`?person=${max.id}&ansicht=liste`);
  });
});

describe("the page of saved filters (B7)", () => {
  it("renames, pins and deletes", async () => {
    const user = userEvent.setup();
    const { calls } = filtersApi({ filters: [urgent, maxOnBoard, hidden] });
    renderApp("/filters");
    expect(await screen.findByRole("heading", { level: 1, name: "Gespeicherte Filter" }));
    expect(await screen.findByText("Alle Projekte · Angeheftet")).toBeInTheDocument();
    expect(screen.getByText("Projekt nicht mehr sichtbar · Angeheftet")).toBeInTheDocument();
    // A filter whose project the user cannot see has nothing to open.
    expect(screen.getAllByRole("link", { name: /öffnen$/ })).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Menü für Dringend" }));
    await user.click(await screen.findByRole("menuitem", { name: "Von Favoriten lösen" }));
    await waitFor(() => {
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: "PATCH",
          path: `/saved-filters/${urgent.id}`,
          body: { pinned: false },
        }),
      );
    });

    await user.click(screen.getByRole("button", { name: "Menü für Altes Projekt" }));
    await user.click(await screen.findByRole("menuitem", { name: "Löschen" }));
    const question = within(
      await screen.findByRole("alertdialog", { name: "„Altes Projekt“ löschen?" }),
    );
    await user.click(question.getByRole("button", { name: "Löschen" }));
    await waitFor(() => {
      expect(
        screen.queryByText("Projekt nicht mehr sichtbar · Angeheftet"),
      ).not.toBeInTheDocument();
    });
  });

  it("explains how to save one while there is none", async () => {
    filtersApi();
    renderApp("/filters");
    expect(await screen.findByText("Noch keine gespeicherten Filter")).toBeInTheDocument();
  });
});
