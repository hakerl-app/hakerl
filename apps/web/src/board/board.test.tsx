import type {
  BoardInfo,
  ColumnInfo,
  ProjectDetails,
  ProjectFieldInfo,
  TaskSummary,
} from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose, offered } from "@/test/select";

// The board in the interface (C1, C2, C4). Dragging cards is tested in the browser
// (e2e/tests/board.spec.ts); the order itself in apps/api/test/board.http.spec.ts.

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
const done: ColumnInfo = { id: ID(13), name: "Erledigt", position: 2, done: false };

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
const filled: BoardInfo = {
  columns: [open, work, done],
  tasks: [
    card(21, "Firewall-Regelwerk prüfen", open, 0, {
      labels: [{ id: ID(31), name: "Netzwerk", color: "blau" }],
      subtaskCount: 5,
      subtaskDoneCount: 2,
      attachmentCount: 1,
      commentCount: 3,
      assignees: [anna],
    }),
    card(22, "Neuen Mitarbeiter anlegen", open, 1, { priority: "HIGH", assignees: [max] }),
    card(23, "Switch-Tausch vorbereiten", work, 0),
    card(24, "Zertifikat verlängern", done, 0, { done: true }),
  ],
};
const single: BoardInfo = {
  columns: [{ id: ID(11), name: "Aufgaben", position: 0, done: false }],
  tasks: [
    card(21, "Einzige Aufgabe", { id: ID(11), name: "Aufgaben", position: 0, done: false }, 0),
  ],
};

function boardApi(
  options: {
    board?: BoardInfo;
    project?: Partial<ProjectDetails>;
    extra?: (call: MockCall) => { status?: number; body?: unknown } | undefined;
    /** Milliseconds every answer to a change takes. */
    slow?: number;
  } = {},
) {
  let board = options.board ?? filled;
  let added = 0;
  const current = { ...project, ...options.project };
  return mockApi({
    delay: (call) => (call.method === "GET" ? 0 : (options.slow ?? 0)),
    handler: (call) => {
      const custom = options.extra?.(call);
      if (custom) return custom;
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [current] };
        if (call.path === `/projects/${project.id}`) return { body: current };
        if (call.path === `/projects/${project.id}/board`) return { body: board };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
        return undefined;
      }
      if (call.method === "POST" && call.path === `/projects/${project.id}/columns`) {
        added += 1;
        const column = {
          id: ID(13 + added),
          name: (call.body as { name: string }).name,
          position: 9,
          done: false,
        };
        board = { ...board, columns: [...board.columns, column] };
        return { status: 201, body: board.columns };
      }
      if (call.method === "PATCH" && call.path.startsWith("/columns/")) {
        const id = call.path.slice("/columns/".length);
        const { name, position } = call.body as { name?: string; position?: number };
        let columns = board.columns.map((column) =>
          column.id === id && name ? { ...column, name } : column,
        );
        if (position !== undefined) {
          const moved = columns.find((column) => column.id === id);
          const others = columns.filter((column) => column.id !== id);
          columns = moved
            ? [...others.slice(0, position), moved, ...others.slice(position)]
            : columns;
        }
        board = {
          ...board,
          columns: columns.map((column, index) => ({ ...column, position: index })),
        };
        return { body: board.columns };
      }
      if (call.method === "DELETE" && call.path.startsWith("/columns/")) {
        const [id = "", query = ""] = call.path.slice("/columns/".length).split("?");
        const target = query.replace("moveTo=", "");
        board = {
          columns: board.columns.filter((column) => column.id !== id),
          tasks: board.tasks.map((task) =>
            task.columnId === id ? { ...task, columnId: target, position: 50 } : task,
          ),
        };
        return { body: board.columns };
      }
      if (call.method === "POST" && call.path === `/projects/${project.id}/tasks`) {
        const { title, columnId } = call.body as { title: string; columnId: string };
        const column = board.columns.find((entry) => entry.id === columnId) ?? open;
        added += 1;
        board = { ...board, tasks: [...board.tasks, card(28 + added, title, column, 99)] };
        return { status: 201, body: { id: ID(28 + added), projectId: project.id } };
      }
      return undefined;
    },
  });
}

type User = ReturnType<typeof userEvent.setup>;

/** Opens a menu behind three dots and chooses an entry of it. */
async function pick(user: User, menu: string, entry: string) {
  await user.click(await screen.findByRole("button", { name: menu }));
  await user.click(await screen.findByRole("menuitem", { name: entry }));
}

/** Asks for the field for a new card at the end of a column (V28) and returns it. */
async function entryIn(user: User, column: string) {
  await user.click(await screen.findByRole("button", { name: `Aufgabe in ${column} anlegen` }));
  return screen.findByRole("textbox", { name: `Neue Aufgabe in ${column}` });
}

/** The names of the columns of the board, in the order of the page. */
const columnNames = () =>
  within(screen.getByRole("group", { name: "Board" }))
    .getAllByRole("region")
    .map((column) => within(column).getByRole("heading", { level: 2 }).textContent);

const cardsIn = (name: string) =>
  within(screen.getByRole("region", { name }))
    .getAllByRole("article")
    .map((entry) => entry.getAttribute("aria-label"));

describe("the board of a project (C1, C4)", () => {
  it("opens for a project with several columns and shows them with their cards", async () => {
    boardApi();
    renderApp(`/projects/${project.id}`);

    const board = await screen.findByRole("group", { name: "Board" });
    expect(
      within(board)
        .getAllByRole("region")
        .map((column) => within(column).getByRole("heading", { level: 2 }).textContent),
    ).toEqual(["Offen", "In Arbeit", "Erledigt"]);
    expect(cardsIn("Offen")).toEqual(["Firewall-Regelwerk prüfen", "Neuen Mitarbeiter anlegen"]);
    expect(cardsIn("In Arbeit")).toEqual(["Switch-Tausch vorbereiten"]);
    // The number of cards, in words for screen readers.
    expect(
      within(screen.getByRole("region", { name: "Offen" })).getByText("2 Aufgaben"),
    ).toBeInTheDocument();
    // The switch between the two looks (V20): a segmented control, one part is chosen.
    const views = screen.getByRole("radiogroup", { name: "Ansicht" });
    expect(within(views).getByRole("radio", { name: "Board" })).toBeChecked();
    expect(within(views).getByRole("radio", { name: "Liste" })).not.toBeChecked();
  });

  it("previews a task on its card: labels, progress, counters, people (C4)", async () => {
    boardApi();
    renderApp(`/projects/${project.id}`);
    const firewall = await screen.findByRole("article", { name: "Firewall-Regelwerk prüfen" });
    expect(within(firewall).getByText("Netzwerk")).toBeInTheDocument();
    expect(
      within(firewall).getByRole("link", { name: "Firewall-Regelwerk prüfen" }),
    ).toHaveAttribute("href", `/tasks/${ID(21)}`);
    expect(firewall).toHaveTextContent("2/5");
    expect(within(firewall).getByText("2 von 5 erledigt")).toBeInTheDocument();
    expect(within(firewall).getByText("1 Anhang")).toBeInTheDocument();
    expect(within(firewall).getByText("3 Kommentare")).toBeInTheDocument();
    expect(within(firewall).getByText("Anna Kern")).toBeInTheDocument();
    const urgent = screen.getByRole("article", { name: "Neuen Mitarbeiter anlegen" });
    expect(urgent).toHaveTextContent("Priorität: Hoch");
    // Done: struck through, and said in words.
    const finished = screen.getByRole("article", { name: "Zertifikat verlängern" });
    expect(within(finished).getByRole("link")).toHaveClass("line-through");
    expect(within(finished).getByText("Erledigt")).toBeInTheDocument();
  });

  it("gives every card a handle for the keyboard, with instructions", async () => {
    boardApi();
    renderApp(`/projects/${project.id}`);
    const handle = await screen.findByRole("button", {
      name: "Karte verschieben: Firewall-Regelwerk prüfen",
    });
    expect(handle).toHaveAccessibleDescription(/nach links und rechts in eine andere Spalte/);
    expect(handle).toHaveAttribute("aria-roledescription", "Karte");
    expect(screen.getAllByRole("button", { name: /^Karte verschieben: / })).toHaveLength(4);
    // No handle to see (V27): it shows only while the keyboard is on it, and the mouse
    // reaches through it to the card.
    expect(handle).toHaveClass("opacity-0", "focus-visible:opacity-100", "pointer-events-none");
  });

  it("adds a card to a column", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi();
    renderApp(`/projects/${project.id}`);
    // No field that looks like an empty card (V28): a quiet button with the word "Aufgabe".
    const button = await screen.findByRole("button", { name: "Aufgabe in In Arbeit anlegen" });
    expect(button).toHaveTextContent(/^Aufgabe$/);
    expect(screen.queryByRole("textbox", { name: /^Neue Aufgabe in/ })).not.toBeInTheDocument();
    const field = await entryIn(user, "In Arbeit");
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    await user.type(field, "USV-Akkus nachbestellen{Enter}");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${project.id}/tasks`,
      body: { title: "USV-Akkus nachbestellen", columnId: work.id },
    });
    await waitFor(() => {
      expect(cardsIn("In Arbeit")).toEqual([
        "Switch-Tausch vorbereiten",
        "USV-Akkus nachbestellen",
      ]);
    });
    expect(field).toHaveValue("");
  });

  it("adds two cards one after the other without the mouse; Escape closes the field (V28)", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi();
    renderApp(`/projects/${project.id}`);
    const button = () => screen.getByRole("button", { name: "Aufgabe in Offen anlegen" });
    (await screen.findByRole("button", { name: "Aufgabe in Offen anlegen" })).focus();
    await user.keyboard("{Enter}");
    const field = await screen.findByRole("textbox", { name: "Neue Aufgabe in Offen" });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    // Enter adds the card; the field stays, empty and with the focus, for the next one.
    await user.keyboard("Erste{Enter}");
    expect(field).toHaveFocus();
    expect(field).toHaveValue("");
    await user.keyboard("Zweite{Enter}");
    expect(
      calls
        .filter((call) => call.method === "POST" && call.path.endsWith("/tasks"))
        .map((call) => call.body),
    ).toEqual([
      { title: "Erste", columnId: open.id },
      { title: "Zweite", columnId: open.id },
    ]);
    await waitFor(() => {
      expect(cardsIn("Offen").slice(-2)).toEqual(["Erste", "Zweite"]);
    });
    expect(field).toHaveFocus();

    // Escape closes the field and drops what was typed; the button has the focus again.
    await user.keyboard("Halb{Escape}");
    expect(
      screen.queryByRole("textbox", { name: "Neue Aufgabe in Offen" }),
    ).not.toBeInTheDocument();
    await waitFor(() => {
      expect(button()).toHaveFocus();
    });
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("textbox", { name: "Neue Aufgabe in Offen" })).toHaveValue("");
  });

  it("turns an empty field back into the button when it is left, and keeps one with text", async () => {
    const user = userEvent.setup();
    boardApi();
    renderApp(`/projects/${project.id}`);
    const field = await entryIn(user, "Offen");
    // Left empty: the button is back, and the focus stays where the click went.
    const other = await entryIn(user, "In Arbeit");
    expect(
      screen.queryByRole("textbox", { name: "Neue Aufgabe in Offen" }),
    ).not.toBeInTheDocument();
    expect(field).not.toBeInTheDocument();
    await waitFor(() => {
      expect(other).toHaveFocus();
    });
    // With text in it, the field stays: nothing typed is lost by a click elsewhere.
    await user.keyboard("Angefangen");
    await user.click(screen.getByRole("button", { name: "Aufgabe in Offen anlegen" }));
    expect(screen.getByRole("textbox", { name: "Neue Aufgabe in In Arbeit" })).toHaveValue(
      "Angefangen",
    );
  });

  it("is for looking only when the user reads: no handles, no fields, no column changes", async () => {
    boardApi({ project: { role: "READ", owner: max } });
    renderApp(`/projects/${project.id}`);
    expect(
      await screen.findByRole("article", { name: "Firewall-Regelwerk prüfen" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Karte verschieben/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^Neue Aufgabe in/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Aufgabe in / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Menü der Spalte/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Neue Spalte" })).not.toBeInTheDocument();
    // The menu of the project has no entry for a new column either.
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Menü des Projekts" }));
    expect(await screen.findByRole("menuitem", { name: "Archiv" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Neue Spalte" })).not.toBeInTheDocument();
  });
});

describe("columns of the board (C1, V27, V30)", () => {
  it("adds a column at the end with the button in sight", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi();
    renderApp(`/projects/${project.id}`);
    // "Neue Spalte" stands next to the filter, not only in the menu of the project: it is
    // looked for at the board. The form shows when the button asks.
    expect(await screen.findByRole("region", { name: "Offen" })).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Name der neuen Spalte" }),
    ).not.toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Neue Spalte" });
    await user.click(button);
    const field = await screen.findByRole("textbox", { name: "Name der neuen Spalte" });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    await user.type(field, "Wartet");
    await user.click(screen.getByRole("button", { name: "Spalte anlegen" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${project.id}/columns`,
      body: { name: "Wartet" },
    });
    expect(await screen.findByRole("region", { name: "Wartet" })).toBeInTheDocument();

    // Escape ends it; the focus goes back to the button it was asked from.
    await user.type(field, "{Escape}");
    expect(
      screen.queryByRole("textbox", { name: "Name der neuen Spalte" }),
    ).not.toBeInTheDocument();
    await waitFor(() => {
      expect(button).toHaveFocus();
    });
  });

  it("opens the same form from the menu of the project", async () => {
    const user = userEvent.setup();
    boardApi();
    renderApp(`/projects/${project.id}`);
    expect(await screen.findByRole("region", { name: "Offen" })).toBeInTheDocument();
    await pick(user, "Menü des Projekts", "Neue Spalte");
    const field = await screen.findByRole("textbox", { name: "Name der neuen Spalte" });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    // "Schließen" ends it; the focus goes back to the menu, which is closed by then.
    await user.click(screen.getByRole("button", { name: "Schließen" }));
    expect(field).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Menü des Projekts" })).toHaveFocus();
    });
  });

  it("leads from the list to the board for a new column", async () => {
    const user = userEvent.setup();
    boardApi({ board: single });
    const { router } = renderApp(`/projects/${project.id}`);
    expect(await screen.findByRole("link", { name: "Einzige Aufgabe" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Liste" })).toBeChecked();
    await pick(user, "Menü des Projekts", "Neue Spalte");
    const field = await screen.findByRole("textbox", { name: "Name der neuen Spalte" });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    expect(router.state.location.search).toBe("?ansicht=board");
    // Back in the list, the form is gone, and it does not come back with the board.
    await user.click(screen.getByRole("radio", { name: "Liste" }));
    await user.click(screen.getByRole("radio", { name: "Board" }));
    expect(await screen.findByRole("region", { name: "Aufgaben" })).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Name der neuen Spalte" }),
    ).not.toBeInTheDocument();
  });

  it("renames a column right in its title (V30)", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi();
    renderApp(`/projects/${project.id}`);
    await pick(user, "Menü der Spalte Offen", "Umbenennen");
    const name = await screen.findByRole("textbox", { name: "Name der Spalte Offen" });
    await waitFor(() => {
      expect(name).toHaveFocus();
    });
    expect(name).toHaveValue("Offen");
    // The field stands where the title stood; the column keeps its name for screen readers.
    expect(screen.getByRole("region", { name: "Offen" })).toContainElement(name);
    await user.clear(name);
    await user.keyboard("Neu{Enter}");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/columns/${open.id}`,
      body: { name: "Neu" },
    });
    expect(await screen.findByRole("region", { name: "Neu" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^Name der Spalte/ })).not.toBeInTheDocument();
    // The focus is back on the menu the renaming was asked from.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Menü der Spalte Neu" })).toHaveFocus();
    });
  });

  it("gives a new name up with Escape, and saves nothing for an empty or unchanged one", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi();
    renderApp(`/projects/${project.id}`);
    const changes = () => calls.filter((call) => call.method === "PATCH");

    await pick(user, "Menü der Spalte Offen", "Umbenennen");
    let name = await screen.findByRole("textbox", { name: "Name der Spalte Offen" });
    await user.clear(name);
    await user.keyboard("Anders{Escape}");
    expect(screen.queryByRole("textbox", { name: /^Name der Spalte/ })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Menü der Spalte Offen" })).toHaveFocus();
    });
    expect(columnNames()).toEqual(["Offen", "In Arbeit", "Erledigt"]);

    // Empty: the column keeps its name.
    await pick(user, "Menü der Spalte Offen", "Umbenennen");
    name = await screen.findByRole("textbox", { name: "Name der Spalte Offen" });
    // The field starts with the stored name, not with what was given up before.
    expect(name).toHaveValue("Offen");
    await user.clear(name);
    await user.keyboard("{Enter}");
    // Unchanged: nothing to save.
    await pick(user, "Menü der Spalte Offen", "Umbenennen");
    name = await screen.findByRole("textbox", { name: "Name der Spalte Offen" });
    await waitFor(() => {
      expect(name).toHaveFocus();
    });
    await user.keyboard("{Enter}");
    expect(changes()).toEqual([]);
    expect(columnNames()).toEqual(["Offen", "In Arbeit", "Erledigt"]);
  });

  it("saves the new name when the field is left, and leaves the focus where the click put it", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi();
    renderApp(`/projects/${project.id}`);
    await pick(user, "Menü der Spalte Offen", "Umbenennen");
    const name = await screen.findByRole("textbox", { name: "Name der Spalte Offen" });
    await user.clear(name);
    await user.keyboard("Eingang");
    await user.click(screen.getByRole("button", { name: "Aufgabe in In Arbeit anlegen" }));
    expect(calls.filter((call) => call.method === "PATCH")).toEqual([
      { method: "PATCH", path: `/columns/${open.id}`, body: { name: "Eingang" } },
    ]);
    expect(await screen.findByRole("region", { name: "Eingang" })).toBeInTheDocument();
    // The click opened the field for a new card there; it has the focus, not the menu.
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Neue Aufgabe in In Arbeit" })).toHaveFocus();
    });
  });

  it("moves and deletes a column from its menu", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi();
    renderApp(`/projects/${project.id}`);

    // The first column cannot go further left; the entry says so and stays in the menu.
    await user.click(await screen.findByRole("button", { name: "Menü der Spalte Offen" }));
    expect(await screen.findByRole("menuitem", { name: "Nach links" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.click(screen.getByRole("menuitem", { name: "Nach rechts" }));
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/columns/${open.id}`,
      body: { position: 1 },
    });
    await waitFor(() => {
      expect(columnNames()).toEqual(["In Arbeit", "Offen", "Erledigt"]);
    });

    // Deleting asks where the tasks go, once.
    await pick(user, "Menü der Spalte Offen", "Löschen");
    const question = within(
      await screen.findByRole("alertdialog", { name: "Spalte „Offen“ löschen?" }),
    );
    expect(question.getByText(/Die Aufgaben bleiben erhalten/)).toBeInTheDocument();
    const target = question.getByRole("combobox", { name: "Die Aufgaben kommen in die Spalte" });
    expect(target).toHaveTextContent("In Arbeit");
    await choose(user, target, "Erledigt");
    await user.click(question.getByRole("button", { name: "Löschen" }));
    expect(calls).toContainEqual({
      method: "DELETE",
      path: `/columns/${open.id}?moveTo=${done.id}`,
      body: undefined,
    });
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Offen" })).not.toBeInTheDocument();
    });
    expect(cardsIn("Erledigt")).toHaveLength(3);
  });

  it("deletes nothing when the question is answered with 'Abbrechen'", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi();
    renderApp(`/projects/${project.id}`);
    await pick(user, "Menü der Spalte Offen", "Löschen");
    const question = within(await screen.findByRole("alertdialog"));
    await user.click(question.getByRole("button", { name: "Abbrechen" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(calls.filter((call) => call.method === "DELETE")).toEqual([]);
    expect(columnNames()).toEqual(["Offen", "In Arbeit", "Erledigt"]);
    // The focus is back on the menu of the column.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Menü der Spalte Offen" })).toHaveFocus();
    });
  });
});

describe("on a phone the header has one line (V36)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("has the switch, the filter and the AI in sight in a row below it (V68)", async () => {
    // A window as narrow as a phone.
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("width <"),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const user = userEvent.setup();
    boardApi();
    const { router } = renderApp(`/projects/${project.id}`);
    await screen.findByRole("group", { name: "Board" });
    const header = screen.getByRole("banner");
    // Neither the switch nor the filter button takes room in the header.
    expect(within(header).queryByRole("radiogroup", { name: "Ansicht" })).not.toBeInTheDocument();
    expect(within(header).queryByRole("button", { name: "Filter" })).not.toBeInTheDocument();

    // They stand in the row below, not in the menu with the three dots.
    await user.click(screen.getByRole("button", { name: "Ansicht: Board" }));
    let menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitemradio", { name: "Board" })).toBeChecked();
    expect(within(menu).getByRole("menuitemradio", { name: "Liste" })).not.toBeChecked();
    await user.click(within(menu).getByRole("menuitemradio", { name: "Liste" }));
    expect(router.state.location.search).toBe("?ansicht=liste");
    expect(screen.queryByRole("group", { name: "Board" })).not.toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Ansicht: Liste" })).toBeInTheDocument();

    // The filter: a button that opens the window with the filters (V31), as a sheet.
    expect(screen.queryByRole("dialog", { name: "Aufgaben filtern" })).not.toBeInTheDocument();
    const open = screen.getByRole("button", { name: "Filter" });
    await user.click(open);
    const sheet = within(await screen.findByRole("dialog", { name: "Aufgaben filtern" }));
    await choose(user, sheet.getByRole("combobox", { name: "Person" }), "Max Steiner");
    expect(router.state.location.search).toBe(`?ansicht=liste&person=${max.id}`);
    await user.click(sheet.getByRole("button", { name: "Schließen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Aufgaben filtern" })).not.toBeInTheDocument();
    });
    // The focus is back on the button the window was asked from.
    await waitFor(() => {
      expect(open).toHaveFocus();
    });
    // The button says how many filters are on; the menu is short.
    expect(open).toHaveAccessibleName("Filter 1 aktiv");
    await user.click(within(header).getByRole("button", { name: "Menü des Projekts" }));
    menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitemradio")).not.toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Einstellungen" })).toBeInTheDocument();
  });
});

describe("the screen answers at once; the server follows (V50)", () => {
  it("ticks a card off at once while the answer is on its way", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi({ slow: 400 });
    renderApp(`/projects/${project.id}`);
    const box = await screen.findByRole("checkbox", {
      name: "Erledigt: Firewall-Regelwerk prüfen",
    });
    expect(box).not.toBeChecked();
    await user.click(box);
    // Ticked before the server has answered.
    expect(calls.some((call) => call.method === "PATCH")).toBe(true);
    expect(box).toBeChecked();
  });

  it("takes the tick back, and says why, when the server refuses it", async () => {
    const user = userEvent.setup();
    boardApi({
      slow: 200,
      extra: (call) =>
        call.method === "PATCH" && call.path.startsWith("/tasks/")
          ? { status: 403, body: { statusCode: 403, code: "FORBIDDEN", message: "no" } }
          : undefined,
    });
    renderApp(`/projects/${project.id}`);
    const box = await screen.findByRole("checkbox", {
      name: "Erledigt: Firewall-Regelwerk prüfen",
    });
    await user.click(box);
    expect(box).toBeChecked();
    await waitFor(() => {
      expect(box).not.toBeChecked();
    });
    // The reason is said (the place of every message of the page is a live region).
    expect(
      screen
        .getAllByRole("alert")
        .some((alert) => alert.textContent.includes("Dafür fehlt dir die Berechtigung.")),
    ).toBe(true);
  });
});

describe("on a phone the columns are a row of buttons and new cards are typed at the bottom (V35, V37)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const asPhone = () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("width <"),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    // jsdom has no scrolling: the board asks for it when a tab is chosen.
    Element.prototype.scrollTo = () => undefined;
  };

  it("shows the columns as a row of buttons with their number of cards; the arrow keys walk them", async () => {
    asPhone();
    const user = userEvent.setup();
    boardApi();
    renderApp(`/projects/${project.id}`);
    const tabs = within(await screen.findByRole("toolbar", { name: "Spalten" }));
    expect(tabs.getAllByRole("button").map((tab) => tab.textContent)).toEqual([
      "Offen 22 Aufgaben",
      "In Arbeit 11 Aufgabe",
      "Erledigt 11 Aufgabe",
    ]);
    // Buttons, not tabs: every column stays in the page, with its heading for screen readers
    // (review of step 3). The row only says which column is in sight.
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("group", { name: "Board" }))
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(["Offen", "In Arbeit", "Erledigt"]);
    // The first column is in sight; its button says so.
    expect(tabs.getByRole("button", { name: /^Offen/ })).toHaveAttribute("aria-current", "true");
    expect(tabs.getByRole("button", { name: /^In Arbeit/ })).not.toHaveAttribute("aria-current");
    // A tab shows its column; the arrow keys go on to the next tab and take the focus along.
    await user.click(tabs.getByRole("button", { name: /^In Arbeit/ }));
    expect(tabs.getByRole("button", { name: /^In Arbeit/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    tabs.getByRole("button", { name: /^In Arbeit/ }).focus();
    await user.keyboard("{ArrowRight}");
    const last = tabs.getByRole("button", { name: /^Erledigt/ });
    expect(last).toHaveAttribute("aria-current", "true");
    expect(last).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(last).toHaveFocus();
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(tabs.getByRole("button", { name: /^Offen/ })).toHaveFocus();
  });

  it("offers a new column with the plus at the end of the row of columns", async () => {
    asPhone();
    const user = userEvent.setup();
    const { calls } = boardApi();
    renderApp(`/projects/${project.id}`);
    await screen.findByRole("toolbar", { name: "Spalten" });
    // Not in the header, which has one line on a phone (V36), but at the tabs of the columns.
    expect(
      within(screen.getByRole("banner")).queryByRole("button", { name: "Neue Spalte" }),
    ).not.toBeInTheDocument();
    const plus = screen.getByRole("button", { name: "Neue Spalte" });
    await user.click(plus);
    const field = await screen.findByRole("textbox", { name: "Name der neuen Spalte" });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    await user.type(field, "Wartet{Enter}");
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: `/projects/${project.id}/columns`,
        body: { name: "Wartet" },
      });
    });
    await user.keyboard("{Escape}");
    expect(field).not.toBeInTheDocument();
    await waitFor(() => {
      expect(plus).toHaveFocus();
    });
  });

  it("has one menu for the column in sight, and the name becomes a field in that column", async () => {
    asPhone();
    const user = userEvent.setup();
    const { calls } = boardApi();
    renderApp(`/projects/${project.id}`);
    await screen.findByRole("toolbar", { name: "Spalten" });
    // One menu, for the column of the chosen tab.
    expect(screen.getAllByRole("button", { name: /^Menü der Spalte/ })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: /^In Arbeit/ }));
    await pick(user, "Menü der Spalte In Arbeit", "Umbenennen");
    const name = await screen.findByRole("textbox", { name: "Name der Spalte In Arbeit" });
    expect(screen.getByRole("region", { name: "In Arbeit" })).toContainElement(name);
    await waitFor(() => {
      expect(name).toHaveFocus();
    });
    await user.keyboard("Läuft{Enter}");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/columns/${work.id}`,
      body: { name: "Läuft" },
    });
    expect(await screen.findByRole("button", { name: /^Läuft/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Menü der Spalte Läuft" })).toHaveFocus();
    });
  });

  it("stays with the column in sight when a column in the middle goes: tab, menu and line agree (review of step 3)", async () => {
    asPhone();
    const user = userEvent.setup();
    boardApi();
    renderApp(`/projects/${project.id}`);
    await screen.findByRole("toolbar", { name: "Spalten" });
    await user.click(screen.getByRole("button", { name: /^In Arbeit/ }));
    await pick(user, "Menü der Spalte In Arbeit", "Löschen");
    const question = within(
      await screen.findByRole("alertdialog", { name: "Spalte „In Arbeit“ löschen?" }),
    );
    await user.click(question.getByRole("button", { name: "Löschen" }));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /^In Arbeit/ })).not.toBeInTheDocument();
    });
    // The board did not move: the column that took the place of the deleted one is in sight,
    // and the tab, the menu and the line for a new card all belong to it.
    expect(screen.getByRole("button", { name: /^Erledigt/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(screen.getByRole("button", { name: /^Offen/ })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("button", { name: "Menü der Spalte Erledigt" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Neue Aufgabe in Erledigt" })).toBeInTheDocument();
  });

  it("types a new card into the line at the bottom, for the column in sight", async () => {
    asPhone();
    const user = userEvent.setup();
    const { calls } = boardApi();
    renderApp(`/projects/${project.id}`);
    await screen.findByRole("toolbar", { name: "Spalten" });
    // No button "Aufgabe" at the end of a column on a phone: the line at the bottom is it.
    expect(
      screen.queryByRole("button", { name: /^Aufgabe in .* anlegen$/ }),
    ).not.toBeInTheDocument();
    const line = screen.getByRole("textbox", { name: "Neue Aufgabe in Offen" });
    expect(line).toHaveAttribute("placeholder", "Aufgabe in „Offen“");
    expect(line.closest("[data-dock]")).not.toBeNull();
    // Another tab, another column: the line follows.
    await user.click(screen.getByRole("button", { name: /^In Arbeit/ }));
    const there = screen.getByRole("textbox", { name: "Neue Aufgabe in In Arbeit" });
    await user.type(there, "Vom Handy{Enter}");
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${project.id}/tasks`,
      body: { title: "Vom Handy", columnId: work.id },
    });
    expect(there).toHaveValue("");
    expect(there).toHaveFocus();
  });
});

describe("board and list are two looks at the same tasks (C2)", () => {
  it("switches to the list in sections and back, and keeps the choice in the address", async () => {
    const user = userEvent.setup();
    boardApi();
    const { router } = renderApp(`/projects/${project.id}`);
    await user.click(await screen.findByRole("radio", { name: "Liste" }));
    expect(router.state.location.search).toBe("?ansicht=liste");
    expect(screen.queryByRole("group", { name: "Board" })).not.toBeInTheDocument();

    // One section per column, in the order of the board, each with its number of tasks.
    const sections = ["Offen", "In Arbeit", "Erledigt"].map((name) =>
      screen.getByRole("region", { name: new RegExp(`^${name}`) }),
    );
    expect(sections.map((section) => within(section).queryAllByRole("link").length)).toEqual([
      2, 1, 1,
    ]);
    expect(screen.getByRole("heading", { level: 3, name: "Offen 2 Aufgaben" })).toBeInTheDocument();
    // In the list a task is checked off right away.
    expect(
      screen.getByRole("checkbox", { name: "Erledigt: Firewall-Regelwerk prüfen" }),
    ).toBeEnabled();

    await user.click(screen.getByRole("radio", { name: "Board" }));
    expect(router.state.location.search).toBe("?ansicht=board");
    expect(await screen.findByRole("group", { name: "Board" })).toBeInTheDocument();
  });

  it("opens a project with one column as a list; the board is one click away", async () => {
    const user = userEvent.setup();
    boardApi({ board: single });
    renderApp(`/projects/${project.id}`);
    expect(await screen.findByRole("link", { name: "Einzige Aufgabe" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Liste" })).toBeChecked();
    expect(screen.queryByRole("group", { name: "Board" })).not.toBeInTheDocument();
    // No sections for a single column.
    expect(screen.queryByRole("heading", { level: 3, name: /Aufgaben/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Board" }));
    expect(await screen.findByRole("region", { name: "Aufgaben" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Menü der Spalte Aufgaben" })).toBeInTheDocument();
  });

  it("lets the list be ordered by hand, by those who may edit (G2)", async () => {
    boardApi();
    const first = renderApp(`/projects/${project.id}?ansicht=liste`);
    const handle = await screen.findByRole("button", {
      name: "Verschieben: Firewall-Regelwerk prüfen",
    });
    // With several sections the instructions name the way into another one: up and down,
    // not left and right as on the board.
    expect(handle).toHaveAccessibleDescription(/auch in den Abschnitt davor oder danach/);
    expect(handle).not.toHaveAccessibleDescription(/links und rechts/);
    expect(handle).toHaveAttribute("aria-roledescription", "sortierbar");
    expect(screen.getAllByRole("button", { name: /^Verschieben: / })).toHaveLength(4);
    first.unmount();

    // Readers get the list without handles.
    boardApi({ project: { role: "READ", owner: max } });
    renderApp(`/projects/${project.id}?ansicht=liste`);
    expect(
      await screen.findByRole("link", { name: /Firewall-Regelwerk prüfen/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Verschieben: / })).not.toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Erledigt: Firewall-Regelwerk prüfen" }),
    ).toBeDisabled();
  });

  it("has no board for a list", async () => {
    boardApi({ board: single, project: { kind: "LIST" } });
    renderApp(`/projects/${project.id}?ansicht=board`);
    expect(await screen.findByRole("link", { name: "Einzige Aufgabe" })).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Ansicht" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Board" })).not.toBeInTheDocument();
  });
});

/** The window of the filter (V31): the page has other fields called "Person" and "Kunde". */
const filters = () => within(screen.getByRole("dialog", { name: "Aufgaben filtern" }));

/** Opens the window of the filter with its button in the header. */
async function openFilters(user: User) {
  await user.click(await screen.findByRole("button", { name: /^Filter( \d aktiv)?$/ }));
  return within(await screen.findByRole("dialog", { name: "Aufgaben filtern" }));
}

describe("filter and grouping (C3)", () => {
  it("filters the board by person, says how many tasks are left and stops ordering by hand", async () => {
    const user = userEvent.setup();
    boardApi();
    const { router } = renderApp(`/projects/${project.id}`);
    const toggle = await screen.findByRole("button", { name: "Filter" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    // One window with the five features (V31), and the grouping, which makes lanes (C8).
    expect(
      filters()
        .getAllByRole("combobox")
        .map((field) => field.getAttribute("aria-label") ?? field.id),
    ).toHaveLength(6);
    for (const name of ["Person", "Label", "Priorität", "Fälligkeit", "Kunde"]) {
      expect(filters().getByRole("combobox", { name })).toBeInTheDocument();
    }
    // Offered is what occurs in the tasks, by name, and "nobody".
    const person = filters().getByRole("combobox", { name: "Person" });
    expect(await offered(user, person)).toEqual([
      "Alle Personen",
      "Anna Kern",
      "Max Steiner",
      "Niemand",
    ]);
    // On the board the grouping makes lanes (C8); without one the board has its columns.
    expect(filters().getByRole("combobox", { name: "Gruppieren nach" })).toBeInTheDocument();

    await choose(user, person, "Max Steiner");
    expect(router.state.location.search).toBe(`?person=${max.id}`);
    expect(cardsIn("Offen")).toEqual(["Neuen Mitarbeiter anlegen"]);
    expect(
      within(screen.getByRole("region", { name: "In Arbeit" })).queryByRole("article"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("1 von 4 Aufgaben")).toHaveAttribute("role", "status");
    // Said in words and with the number of filters, not by a colour.
    expect(toggle).toHaveAccessibleName("Filter 1 aktiv");
    // Among hidden cards a place could not be told: no handles and no new cards.
    expect(screen.queryByRole("button", { name: /^Karte verschieben/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Aufgabe in / })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^Neue Aufgabe in/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Solange ein Filter aktiv ist/)).toBeInTheDocument();

    // The window stays open for the next choice; "Schließen" ends it, the focus goes back.
    expect(filters().getByRole("combobox", { name: "Person" })).toHaveAttribute(
      "data-value",
      max.id,
    );
    await user.click(filters().getByRole("button", { name: "Schließen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Aufgaben filtern" })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(toggle).toHaveFocus();
    });

    // What is on stands as a chip below the title; "Alle entfernen" takes everything off.
    expect(
      screen.getByRole("button", { name: "Person: Max Steiner entfernen" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Alle entfernen" }));
    expect(router.state.location.search).toBe("");
    expect(cardsIn("Offen")).toEqual(["Firewall-Regelwerk prüfen", "Neuen Mitarbeiter anlegen"]);
    expect(screen.getAllByRole("button", { name: /^Karte verschieben: / })).toHaveLength(4);
    expect(screen.queryByText(/Solange ein Filter aktiv ist/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /entfernen$/ })).not.toBeInTheDocument();
    // The button is gone; the focus is on the one that stays.
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAccessibleName("Filter");
  });

  it("filters by own fields: with or without a value, or one of the values of a choice (A15)", async () => {
    const user = userEvent.setup();
    const [phase, hours, gone, plan, build] = [ID(61), ID(62), ID(63), ID(64), ID(65)];
    const fields: ProjectFieldInfo[] = [
      {
        id: phase,
        name: "Phase",
        kind: "CHOICE",
        options: [
          { id: plan, name: "Planung" },
          { id: build, name: "Bau" },
        ],
        used: 2,
      },
      { id: hours, name: "Stunden", kind: "NUMBER", options: [], used: 1 },
    ];
    const values = [{ [phase]: plan, [hours]: 3 }, { [phase]: build }];
    boardApi({
      board: {
        ...filled,
        tasks: filled.tasks.map((entry, index) => ({ ...entry, fields: values[index] ?? {} })),
      },
      extra: (call) =>
        call.method === "GET" && call.path === `/projects/${project.id}/fields`
          ? { body: fields }
          : undefined,
    });
    const { router } = renderApp(`/projects/${project.id}?ansicht=liste&feld-${gone}=mit`);
    const search = () => new URLSearchParams(router.state.location.search);

    // A condition on a field that was deleted meanwhile says so and can be taken off.
    await user.click(
      await screen.findByRole("button", { name: "Feld gibt es nicht mehr entfernen" }),
    );
    expect(search().has(`feld-${gone}`)).toBe(false);

    const window = await openFilters(user);
    const number = window.getByRole("combobox", { name: "Stunden" });
    expect(await offered(user, number)).toEqual(["Alle", "Mit Wert", "Ohne Wert"]);
    await choose(user, number, "Mit Wert");
    expect(search().get(`feld-${hours}`)).toBe("mit");
    expect(screen.getByText("1 von 4 Aufgaben")).toBeInTheDocument();
    await choose(user, number, "Alle");
    expect(search().has(`feld-${hours}`)).toBe(false);

    // A choice takes several values at once; the list stays open while ticking.
    await user.click(window.getByRole("combobox", { name: "Phase" }));
    const list = await screen.findByRole("listbox", { name: "Phase" });
    expect(list).toHaveAttribute("aria-multiselectable", "true");
    await user.click(within(list).getByRole("option", { name: "Planung" }));
    await user.click(within(list).getByRole("option", { name: "Ohne Wert" }));
    expect(within(list).getByRole("option", { name: "Planung" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(search().get(`feld-${phase}`)).toBe(`${plan},ohne`);
    expect(screen.getByText("3 von 4 Aufgaben")).toBeInTheDocument();
    expect(window.getByRole("combobox", { name: "Phase" })).toHaveTextContent(
      "Planung oder Ohne Wert",
    );
    expect(screen.getByRole("button", { name: "Filter 1 aktiv" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(window.getByRole("button", { name: "Schließen" }));
    await user.click(
      screen.getByRole("button", { name: "Phase: Planung oder ohne Wert entfernen" }),
    );
    expect(search().has(`feld-${phase}`)).toBe(false);

    // A choice groups the list: its values in their order, "Ohne Wert" last. A number does not.
    await openFilters(user);
    const grouping = filters().getByRole("combobox", { name: "Gruppieren nach" });
    expect(await offered(user, grouping)).not.toContain("Stunden");
    await choose(user, grouping, "Phase");
    expect(search().get("gruppe")).toBe(`feld-${phase}`);
    expect(
      screen
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.firstChild?.textContent),
    ).toEqual(["Planung", "Bau", "Ohne Wert"]);
    expect(screen.getByRole("heading", { level: 3, name: "Ohne Wert 2 Aufgaben" })).toBeVisible();
  });

  it("shows every filter that is on as a chip with a cross; removing one keeps the focus near (V31)", async () => {
    const user = userEvent.setup();
    boardApi();
    const { router } = renderApp(
      `/projects/${project.id}?person=${max.id}&label=none&prio=HIGH&faellig=none`,
    );
    await screen.findByRole("group", { name: "Board" });
    const chips = () =>
      screen.getAllByRole("button", { name: /entfernen$/ }).map((chip) => chip.textContent);
    // In the order of the window, each with its feature and its value in words.
    expect(chips()).toEqual([
      "Person: Max Steiner entfernen",
      "Label: Ohne Label entfernen",
      "Priorität: Hoch entfernen",
      "Fälligkeit: Ohne Fälligkeit entfernen",
      "Alle entfernen",
    ]);
    expect(screen.getByRole("button", { name: "Filter 4 aktiv" })).toBeInTheDocument();

    // A chip in the middle goes: the one that takes its place has the focus.
    await user.click(screen.getByRole("button", { name: "Label: Ohne Label entfernen" }));
    expect(router.state.location.search).toBe(`?person=${max.id}&prio=HIGH&faellig=none`);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Priorität: Hoch entfernen" })).toHaveFocus();
    });
    // The last chip goes: the one before it has the focus.
    screen.getByRole("button", { name: "Fälligkeit: Ohne Fälligkeit entfernen" }).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Priorität: Hoch entfernen" })).toHaveFocus();
    });
    expect(screen.getByRole("button", { name: "Filter 2 aktiv" })).toBeInTheDocument();
    // No chip is left: the focus goes to the button "Filter".
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Person: Max Steiner entfernen" })).toHaveFocus();
    });
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Filter" })).toHaveFocus();
    });
    expect(router.state.location.search).toBe("");
    expect(screen.queryByRole("button", { name: /entfernen$/ })).not.toBeInTheDocument();
  });

  it("reads several filters from the address and applies them to the list", async () => {
    const user = userEvent.setup();
    boardApi();
    renderApp(`/projects/${project.id}?ansicht=liste&prio=HIGH&person=${max.id}`);
    expect(
      await screen.findByRole("link", { name: /Neuen Mitarbeiter anlegen/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Firewall/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Switch-Tausch/ })).not.toBeInTheDocument();
    // Filters from the address stand as chips; the window stays closed until asked for.
    expect(screen.getByRole("button", { name: "Filter 2 aktiv" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(
      screen.getByRole("button", { name: "Person: Max Steiner entfernen" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Priorität: Hoch entfernen" })).toBeInTheDocument();
    expect(screen.getByText("1 von 4 Aufgaben")).toBeInTheDocument();
    // No ordering by hand and no new task; checking off still works.
    expect(screen.queryByRole("button", { name: /^Verschieben: / })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Neue Aufgabe" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Erledigt: Neuen Mitarbeiter anlegen" }),
    ).toBeEnabled();
    // The fields of the window show them.
    const fields = await openFilters(user);
    expect(fields.getByRole("combobox", { name: "Priorität" })).toHaveAttribute(
      "data-value",
      "HIGH",
    );
    expect(fields.getByRole("combobox", { name: "Person" })).toHaveAttribute("data-value", max.id);
  });

  it("offers 'without' choices and says when nothing fits", async () => {
    const user = userEvent.setup();
    boardApi();
    renderApp(`/projects/${project.id}?ansicht=liste&label=none`);
    // Three tasks have no label.
    expect(await screen.findByText("3 von 4 Aufgaben")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Firewall/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Label: Ohne Label entfernen" })).toBeInTheDocument();
    const fields = await openFilters(user);
    expect(fields.getByRole("combobox", { name: "Label" })).toHaveAttribute("data-value", "none");

    await choose(user, fields.getByRole("combobox", { name: "Priorität" }), "Niedrig");
    expect(screen.getByText("0 von 4 Aufgaben")).toBeInTheDocument();
    expect(screen.getByText("Keine Aufgabe passt zu diesem Filter.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 3, name: /^Offen/ })).not.toBeInTheDocument();
    // "Alle entfernen" in the window takes both off.
    await user.click(fields.getByRole("button", { name: "Alle entfernen" }));
    expect(await screen.findByRole("link", { name: /Firewall/ })).toBeInTheDocument();
    expect(fields.getByRole("button", { name: "Alle entfernen" })).toBeDisabled();
  });

  it("filters by due date and by customer", async () => {
    const user = userEvent.setup();
    const huber = { id: ID(41), name: "Huber GmbH", code: "HUB", status: "ACTIVE" as const };
    boardApi({
      board: {
        columns: [open, work, done],
        tasks: [
          card(21, "Angebot schreiben", open, 0, { customer: huber, dueDate: "2020-01-01" }),
          card(22, "Lizenz prüfen", open, 1, { customer: huber }),
          card(23, "Interne Notiz", work, 0),
        ],
      },
    });
    renderApp(`/projects/${project.id}`);
    await openFilters(user);
    const customer = filters().getByRole("combobox", { name: "Kunde" });
    expect(await offered(user, customer)).toEqual(["Alle Kunden", "Huber GmbH", "Ohne Kunde"]);
    await choose(user, customer, "Huber GmbH");
    expect(cardsIn("Offen")).toEqual(["Angebot schreiben", "Lizenz prüfen"]);
    await choose(user, filters().getByRole("combobox", { name: "Fälligkeit" }), "Überfällig");
    expect(cardsIn("Offen")).toEqual(["Angebot schreiben"]);
    await choose(user, customer, "Ohne Kunde");
    await choose(user, filters().getByRole("combobox", { name: "Fälligkeit" }), "Ohne Fälligkeit");
    expect(cardsIn("In Arbeit")).toEqual(["Interne Notiz"]);
    expect(screen.getByText("1 von 3 Aufgaben")).toBeInTheDocument();
  });

  it("groups the list by person: a task stands under each of its people, 'nobody' last", async () => {
    const user = userEvent.setup();
    boardApi();
    const { router } = renderApp(`/projects/${project.id}?ansicht=liste`);
    await openFilters(user);
    const grouping = filters().getByRole("combobox", { name: "Gruppieren nach" });
    expect(grouping).toHaveAttribute("data-value", "column");
    await choose(user, grouping, "Person");
    expect(router.state.location.search).toBe("?ansicht=liste&gruppe=person");

    const sections = screen.getAllByRole("region", { name: /\d Aufgaben?$/ });
    expect(sections.map((section) => section.getAttribute("aria-labelledby"))).toHaveLength(3);
    expect(
      sections.map((section) => within(section).getByRole("heading", { level: 3 }).firstChild),
    ).toEqual([
      expect.objectContaining({ textContent: "Anna Kern" }),
      expect.objectContaining({ textContent: "Max Steiner" }),
      expect.objectContaining({ textContent: "Niemand" }),
    ]);
    expect(
      screen.getByRole("heading", { level: 3, name: "Niemand 2 Aufgaben" }),
    ).toBeInTheDocument();
    // Places belong to the columns: no ordering by hand here, and it is said. Adding works.
    expect(screen.queryByRole("button", { name: /^Verschieben: / })).not.toBeInTheDocument();
    expect(screen.getByText(/In dieser Gruppierung/)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Neue Aufgabe" })).toBeInTheDocument();

    // By priority: the highest first, in words.
    await choose(user, grouping, "Priorität");
    expect(router.state.location.search).toBe("?ansicht=liste&gruppe=priority");
    expect(screen.getByRole("heading", { level: 3, name: "Hoch 1 Aufgabe" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Keine 3 Aufgaben" })).toBeInTheDocument();
    // Back to the columns: the parameter leaves the address, the handles are back.
    await choose(user, grouping, "Spalte");
    expect(router.state.location.search).toBe("?ansicht=liste");
    expect(screen.getAllByRole("button", { name: /^Verschieben: / })).toHaveLength(4);
  });

  it("keeps a choice in the field that no task offers any more", async () => {
    boardApi();
    const user = userEvent.setup();
    renderApp(`/projects/${project.id}?person=${ID(77)}`);
    expect(await screen.findByText("0 von 4 Aufgaben")).toBeInTheDocument();
    // The chip says so, and so does the field; the list still holds the choice.
    expect(
      screen.getByRole("button", { name: "Person: Nicht mehr vorhanden entfernen" }),
    ).toBeInTheDocument();
    const person = (await openFilters(user)).getByRole("combobox", { name: "Person" });
    expect(person).toHaveAttribute("data-value", ID(77));
    expect(person).toHaveTextContent("Nicht mehr vorhanden");
    expect(await offered(user, person)).toContain("Nicht mehr vorhanden");
  });

  it("does not point at a field that is not there when an empty list is filtered (review)", async () => {
    boardApi({ board: { columns: [open], tasks: [] } });
    renderApp(`/projects/${project.id}?ansicht=liste&prio=HIGH`);
    expect(await screen.findByRole("heading", { name: "Noch keine Aufgaben" })).toBeInTheDocument();
    // With a filter on there is no field for a new task, so nothing says "the field above".
    expect(screen.queryByRole("textbox", { name: "Neue Aufgabe" })).not.toBeInTheDocument();
    expect(
      screen.queryByText("Die erste Aufgabe kommt über das Feld oben."),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Aufgabe notieren" })).not.toBeInTheDocument();
  });

  it("lets readers filter too, without a word about ordering", async () => {
    const user = userEvent.setup();
    boardApi({ project: { role: "READ", owner: max } });
    renderApp(`/projects/${project.id}`);
    await openFilters(user);
    await choose(user, filters().getByRole("combobox", { name: "Label" }), "Netzwerk");
    expect(cardsIn("Offen")).toEqual(["Firewall-Regelwerk prüfen"]);
    expect(screen.queryByText(/Solange ein Filter aktiv ist/)).not.toBeInTheDocument();
  });
});

describe("entering several things in a row (review of phase 5)", () => {
  const sent = (calls: readonly MockCall[], path: string, field: "title" | "name") =>
    calls
      .filter((call) => call.method === "POST" && call.path === path)
      .map((call) => (call.body as Record<string, string>)[field]);

  it("keeps every card that is typed while the server is still busy with the one before", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi({ slow: 60 });
    renderApp(`/projects/${project.id}`);
    const field = await entryIn(user, "In Arbeit");
    await user.type(field, "Router tauschen{Enter}Backup pruefen{Enter}USV testen{Enter}");
    // The field is free again at once, and nothing typed meanwhile was lost.
    expect(field).toHaveValue("");
    await waitFor(() => {
      expect(sent(calls, `/projects/${project.id}/tasks`, "title")).toEqual([
        "Router tauschen",
        "Backup pruefen",
        "USV testen",
      ]);
    });
    await waitFor(() => {
      expect(cardsIn("In Arbeit")).toEqual([
        "Switch-Tausch vorbereiten",
        "Router tauschen",
        "Backup pruefen",
        "USV testen",
      ]);
    });
  });

  it("does the same for columns and for the tasks of the list", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi({ slow: 60 });
    const first = renderApp(`/projects/${project.id}`);
    await pick(user, "Menü des Projekts", "Neue Spalte");
    const column = await screen.findByRole("textbox", { name: "Name der neuen Spalte" });
    await user.type(column, "Wartet{Enter}Geprüft{Enter}");
    await waitFor(() => {
      expect(sent(calls, `/projects/${project.id}/columns`, "name")).toEqual(["Wartet", "Geprüft"]);
    });
    first.unmount();

    const again = boardApi({ slow: 60 });
    renderApp(`/projects/${project.id}?ansicht=liste`);
    const task = await screen.findByRole("textbox", { name: "Neue Aufgabe" });
    await user.type(task, "Erste{Enter}Zweite{Enter}Dritte{Enter}");
    await waitFor(() => {
      expect(sent(again.calls, `/projects/${project.id}/tasks`, "title")).toEqual([
        "Erste",
        "Zweite",
        "Dritte",
      ]);
    });
  });

  it("gives the text back and names it when an entry is refused", async () => {
    const user = userEvent.setup();
    boardApi({
      extra: (call) =>
        call.method === "POST" && call.path.endsWith("/tasks")
          ? { status: 500, body: { statusCode: 500, code: "INTERNAL", message: "boom" } }
          : undefined,
    });
    renderApp(`/projects/${project.id}`);
    const field = await entryIn(user, "In Arbeit");
    await user.type(field, "Router tauschen{Enter}");
    const column = screen.getByRole("region", { name: "In Arbeit" });
    expect(await within(column).findByRole("alert")).toHaveTextContent(
      /„Router tauschen“ wurde nicht gespeichert\. Das hat nicht geklappt/,
    );
    expect(field).toHaveValue("Router tauschen");
  });
});

describe("the menu of a column and the keyboard (review of phase 5, V30)", () => {
  /** Opens the menu that has the focus with Enter and walks to an entry with the arrows. */
  async function walkTo(user: User, entry: string) {
    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    for (let step = 0; step < 8; step += 1) {
      if (document.activeElement?.textContent === entry) break;
      await user.keyboard("{ArrowDown}");
    }
    expect(document.activeElement).toHaveTextContent(entry);
    await user.keyboard("{Enter}");
  }

  it("keeps the focus on the menu of a column that moves, and moves it on after deleting", async () => {
    const user = userEvent.setup();
    boardApi();
    renderApp(`/projects/${project.id}`);
    const menu = () => screen.getByRole("button", { name: "Menü der Spalte Offen" });
    (await screen.findByRole("button", { name: "Menü der Spalte Offen" })).focus();

    // Moving twice in a row without the mouse: the menu of the column keeps the focus,
    // also though the column changed places on the page.
    await walkTo(user, "Nach rechts");
    await waitFor(() => {
      expect(columnNames()).toEqual(["In Arbeit", "Offen", "Erledigt"]);
    });
    await waitFor(() => {
      expect(menu()).toHaveFocus();
    });
    await walkTo(user, "Nach rechts");
    await waitFor(() => {
      expect(columnNames()).toEqual(["In Arbeit", "Erledigt", "Offen"]);
    });
    await waitFor(() => {
      expect(menu()).toHaveFocus();
    });

    // Renaming with the keyboard: the name is marked, typing replaces it, Enter saves, and
    // the focus is on the menu again.
    await walkTo(user, "Umbenennen");
    const name = await screen.findByRole("textbox", { name: "Name der Spalte Offen" });
    await waitFor(() => {
      expect(name).toHaveFocus();
    });
    await user.keyboard("Wartet{Enter}");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Menü der Spalte Wartet" })).toHaveFocus();
    });
    expect(columnNames()).toEqual(["In Arbeit", "Erledigt", "Wartet"]);

    // Deleting: the column is gone, the focus goes to the menu of the column that stands at
    // its place now. Here that is the last one left.
    await walkTo(user, "Löschen");
    const question = within(await screen.findByRole("alertdialog"));
    await user.click(question.getByRole("button", { name: "Löschen" }));
    await waitFor(() => {
      expect(columnNames()).toEqual(["In Arbeit", "Erledigt"]);
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Menü der Spalte Erledigt" })).toHaveFocus();
    });
  });

  it("keeps the last column, and sends the delete target that is shown for one that came later", async () => {
    const user = userEvent.setup();
    const { calls } = boardApi({ board: single });
    renderApp(`/projects/${project.id}?ansicht=board`);
    // The last column stays: the entry is off, and the menu says why.
    await user.click(await screen.findByRole("button", { name: "Menü der Spalte Aufgaben" }));
    expect(await screen.findByRole("menuitem", { name: "Löschen" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByText("Die letzte Spalte lässt sich nicht löschen.")).toBeInTheDocument();
    await user.keyboard("{Escape}");

    // A second column appears.
    await pick(user, "Menü des Projekts", "Neue Spalte");
    await user.type(
      await screen.findByRole("textbox", { name: "Name der neuen Spalte" }),
      "Fertig{Enter}",
    );
    expect(await screen.findByRole("region", { name: "Fertig" })).toBeInTheDocument();
    await pick(user, "Menü der Spalte Aufgaben", "Löschen");
    const question = within(await screen.findByRole("alertdialog"));
    expect(
      question.getByRole("combobox", { name: "Die Aufgaben kommen in die Spalte" }),
    ).toHaveTextContent("Fertig");
    await user.click(question.getByRole("button", { name: "Löschen" }));
    expect(calls).toContainEqual({
      method: "DELETE",
      path: `/columns/${ID(11)}?moveTo=${ID(14)}`,
      body: undefined,
    });
  });
});

describe("the keyboard focus in a grouped or filtered list (review of phase 5)", () => {
  /** A server on which checking a task off works. */
  function checkingApi() {
    let tasks = filled.tasks.map((task) =>
      task.id === ID(22) ? { ...task, dueDate: "2020-01-01" } : task,
    );
    return boardApi({
      extra: (call) => {
        if (call.method === "GET" && call.path === `/projects/${project.id}/board`) {
          return { body: { columns: filled.columns, tasks } };
        }
        if (call.method === "PATCH" && call.path.startsWith("/tasks/")) {
          const id = call.path.slice("/tasks/".length);
          tasks = tasks.map((task) =>
            task.id === id ? { ...task, ...(call.body as Partial<TaskSummary>) } : task,
          );
          return { body: tasks.find((task) => task.id === id) };
        }
        return undefined;
      },
    });
  }

  it("stays on the box of the task when checking it off moves it to another group", async () => {
    const user = userEvent.setup();
    checkingApi();
    renderApp(`/projects/${project.id}?ansicht=liste&gruppe=due`);
    const box = await screen.findByRole("checkbox", {
      name: "Erledigt: Switch-Tausch vorbereiten",
    });
    box.focus();
    await user.keyboard(" ");
    // The task now stands under "Erledigt"; its row was built anew there.
    await waitFor(() => {
      const done = screen.getByRole("region", { name: /^Erledigt \d/ });
      expect(
        within(done).getByRole("checkbox", { name: "Erledigt: Switch-Tausch vorbereiten" }),
      ).toBeChecked();
    });
    await waitFor(() => {
      expect(
        screen.getByRole("checkbox", { name: "Erledigt: Switch-Tausch vorbereiten" }),
      ).toHaveFocus();
    });
  });

  it("goes to the row that takes the place of a task the filter no longer shows", async () => {
    const user = userEvent.setup();
    checkingApi();
    // Overdue: only "Neuen Mitarbeiter anlegen". Checked off, it leaves the list.
    renderApp(`/projects/${project.id}?ansicht=liste&faellig=overdue`);
    const box = await screen.findByRole("checkbox", {
      name: "Erledigt: Neuen Mitarbeiter anlegen",
    });
    box.focus();
    await user.keyboard(" ");
    await waitFor(() => {
      expect(
        screen.queryByRole("checkbox", { name: "Erledigt: Neuen Mitarbeiter anlegen" }),
      ).not.toBeInTheDocument();
    });
    // Nothing is left to take its place: the filter button has the focus.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Filter 1 aktiv" })).toHaveFocus();
    });
  });
});

describe("checking off on the board and the done column (U2, C11)", () => {
  const doneColumn: ColumnInfo = { ...done, done: true };
  const withDone: BoardInfo = {
    columns: [open, work, doneColumn],
    tasks: filled.tasks,
  };
  /** A server that checks tasks off the way SPEC 4.4 says: to the top of the done column. */
  function doneApi(options: { project?: Partial<ProjectDetails> } = {}) {
    let tasks = [...withDone.tasks];
    let columns = [...withDone.columns];
    return boardApi({
      ...options,
      extra: (call) => {
        if (call.method === "GET" && call.path === `/projects/${project.id}/board`) {
          return { body: { columns, tasks } };
        }
        if (call.method === "PATCH" && call.path.startsWith("/tasks/")) {
          const id = call.path.slice("/tasks/".length);
          const changes = call.body as { done?: boolean };
          tasks = tasks.map((task) =>
            task.id === id
              ? {
                  ...task,
                  ...changes,
                  ...(changes.done === true ? { columnId: doneColumn.id, position: -1 } : {}),
                  ...(changes.done === false ? { columnId: open.id, position: 99 } : {}),
                }
              : task,
          );
          return { body: tasks.find((task) => task.id === id) };
        }
        // Back to where it stood (V52).
        if (call.method === "POST" && call.path.endsWith("/undo-done")) {
          const id = call.path.slice("/tasks/".length, -"/undo-done".length);
          const before = call.body as { columnId: string; position: number };
          tasks = tasks.map((task) =>
            task.id === id ? { ...task, ...before, done: false } : task,
          );
          return { body: tasks.find((task) => task.id === id) };
        }
        if (call.method === "PATCH" && call.path.startsWith("/columns/")) {
          const id = call.path.slice("/columns/".length);
          const changes = call.body as { done?: boolean };
          if (changes.done !== undefined) {
            columns = columns.map((column) => ({
              ...column,
              done: column.id === id ? changes.done === true : changes.done ? false : column.done,
            }));
            return { body: columns };
          }
        }
        return undefined;
      },
    });
  }

  it("has a box on every card; checking it sends the task to the done column, the focus follows", async () => {
    const user = userEvent.setup();
    const { calls } = doneApi();
    renderApp(`/projects/${project.id}`);
    const box = await screen.findByRole("checkbox", {
      name: "Erledigt: Firewall-Regelwerk prüfen",
    });
    expect(box).not.toBeChecked();
    // What is done already shows its box checked.
    expect(screen.getByRole("checkbox", { name: "Erledigt: Zertifikat verlängern" })).toBeChecked();
    expect(screen.getAllByRole("checkbox", { name: /^Erledigt: / })).toHaveLength(4);

    box.focus();
    await user.keyboard(" ");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/tasks/${ID(21)}`,
      body: { done: true },
    });
    await waitFor(() => {
      expect(cardsIn("Erledigt")).toEqual(["Firewall-Regelwerk prüfen", "Zertifikat verlängern"]);
    });
    expect(cardsIn("Offen")).toEqual(["Neuen Mitarbeiter anlegen"]);
    // The card was built anew in the other column; its box has the focus and is checked.
    const moved = screen.getByRole("checkbox", { name: "Erledigt: Firewall-Regelwerk prüfen" });
    expect(moved).toBeChecked();
    await waitFor(() => {
      expect(moved).toHaveFocus();
    });
    // Struck through and said in words, not by colour alone.
    const card = screen.getByRole("article", { name: "Firewall-Regelwerk prüfen" });
    expect(within(card).getByRole("link")).toHaveClass("line-through");
    expect(within(card).getByText("Erledigt")).toBeInTheDocument();
  });

  it("offers „Rückgängig“ after a tick, which puts the card back where it stood (V52)", async () => {
    const user = userEvent.setup();
    const { calls } = doneApi();
    renderApp(`/projects/${project.id}`);
    await user.click(
      await screen.findByRole("checkbox", { name: "Erledigt: Firewall-Regelwerk prüfen" }),
    );
    await waitFor(() => {
      expect(cardsIn("Erledigt")).toEqual(["Firewall-Regelwerk prüfen", "Zertifikat verlängern"]);
    });
    const text = await screen.findByText("„Firewall-Regelwerk prüfen“ erledigt.");
    const notice = text.closest<HTMLElement>("[data-undo]");
    if (!notice) throw new Error("no notice");
    await user.click(within(notice).getByRole("button", { name: "Rückgängig" }));
    // The place it had before the tick: first in "Offen".
    expect(calls).toContainEqual({
      method: "POST",
      path: `/tasks/${ID(21)}/undo-done`,
      body: { columnId: open.id, position: 0 },
    });
    await waitFor(() => {
      expect(cardsIn("Offen")).toEqual(["Firewall-Regelwerk prüfen", "Neuen Mitarbeiter anlegen"]);
    });
    expect(screen.queryByText("„Firewall-Regelwerk prüfen“ erledigt.")).not.toBeInTheDocument();
    // Opening a task again offers nothing: one more click on the box undoes it.
    await user.click(screen.getByRole("checkbox", { name: "Erledigt: Zertifikat verlängern" }));
    await waitFor(() => {
      expect(cardsIn("Offen")).toContain("Zertifikat verlängern");
    });
    expect(document.querySelector("[data-undo]")).toBeNull();
  });

  it("takes the tick back the same way when the box is clicked again while the notice stands (review of step 5)", async () => {
    const user = userEvent.setup();
    const { calls } = doneApi();
    renderApp(`/projects/${project.id}`);
    await user.click(
      await screen.findByRole("checkbox", { name: "Erledigt: Firewall-Regelwerk prüfen" }),
    );
    await screen.findByText("„Firewall-Regelwerk prüfen“ erledigt.");
    await user.click(
      await screen.findByRole("checkbox", { name: "Erledigt: Firewall-Regelwerk prüfen" }),
    );
    // Not a plain "open again": that would leave the next task of a series standing.
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "POST",
        path: `/tasks/${ID(21)}/undo-done`,
        body: { columnId: open.id, position: 0 },
      });
    });
    expect(calls).not.toContainEqual(
      expect.objectContaining({ method: "PATCH", body: { done: false } }),
    );
    // The notice is used up.
    await waitFor(() => {
      expect(screen.queryByText("„Firewall-Regelwerk prüfen“ erledigt.")).not.toBeInTheDocument();
    });
  });

  it("keeps the focus on the box also when the page was opened straight as a board", async () => {
    // With the address naming the board, the board is drawn at once, before its data is
    // there (review of phase 5b: the focus keeper found nothing to listen on).
    const user = userEvent.setup();
    doneApi();
    renderApp(`/projects/${project.id}?ansicht=board`);
    const box = await screen.findByRole("checkbox", {
      name: "Erledigt: Firewall-Regelwerk prüfen",
    });
    box.focus();
    await user.keyboard(" ");
    await waitFor(() => {
      expect(cardsIn("Erledigt")).toEqual(["Firewall-Regelwerk prüfen", "Zertifikat verlängern"]);
    });
    const moved = screen.getByRole("checkbox", { name: "Erledigt: Firewall-Regelwerk prüfen" });
    await waitFor(() => {
      expect(moved).toHaveFocus();
    });
  });

  it("shows readers the state of the boxes without a way to change it", async () => {
    doneApi({ project: { role: "READ", owner: max } });
    renderApp(`/projects/${project.id}`);
    const box = await screen.findByRole("checkbox", {
      name: "Erledigt: Firewall-Regelwerk prüfen",
    });
    expect(box).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Erledigt: Zertifikat verlängern" })).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Erledigt: Zertifikat verlängern" }),
    ).toBeDisabled();
  });

  it("marks the done column with a named sign and lets another column take the mark (V27, V30)", async () => {
    const user = userEvent.setup();
    const { calls } = doneApi();
    renderApp(`/projects/${project.id}`);
    const marked = (name: string) =>
      within(screen.getByRole("region", { name })).queryByRole("img", { name: "Erledigt-Spalte" });
    await screen.findByRole("region", { name: "Erledigt" });
    // A sign next to the name, with its name for screen readers and as a hint for the mouse.
    expect(marked("Erledigt")).toHaveAttribute("title", "Erledigt-Spalte");
    expect(marked("Offen")).not.toBeInTheDocument();
    // The name of the column itself stays what it is.
    expect(
      within(screen.getByRole("region", { name: "Erledigt" })).getByRole("heading", { level: 2 }),
    ).toHaveTextContent(/^Erledigt$/);

    // The switch is an entry of the menu of the column.
    const menu = screen.getByRole("button", { name: "Menü der Spalte In Arbeit" });
    await user.click(menu);
    const mark = await screen.findByRole("menuitemcheckbox", { name: "Als Erledigt-Spalte" });
    expect(mark).not.toBeChecked();
    await user.click(mark);
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/columns/${work.id}`,
      body: { done: true },
    });
    // One per board: the mark left the column that had it.
    await waitFor(() => {
      expect(marked("In Arbeit")).toBeInTheDocument();
    });
    expect(marked("Erledigt")).not.toBeInTheDocument();
    // The focus stays at the menu, and the menu shows the new state.
    await waitFor(() => {
      expect(menu).toHaveFocus();
    });
    await user.click(menu);
    expect(
      await screen.findByRole("menuitemcheckbox", { name: "Als Erledigt-Spalte" }),
    ).toBeChecked();
    // Taking the mark away again is the same entry.
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Als Erledigt-Spalte" }));
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/columns/${work.id}`,
      body: { done: false },
    });
  });

  it("marks the section of the done column in the list as well", async () => {
    doneApi();
    renderApp(`/projects/${project.id}?ansicht=liste`);
    const section = await screen.findByRole("region", { name: /^Erledigt 1 Aufgabe/ });
    expect(within(section).getByText("Erledigt-Spalte")).toBeInTheDocument();
  });
});
