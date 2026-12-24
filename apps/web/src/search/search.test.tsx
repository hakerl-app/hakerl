import {
  type ProjectInfo,
  SEARCH_MARK_END as E,
  SEARCH_MARK_START as S,
  type SearchHit,
  type SearchResult,
  type ViewTask,
} from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Search in the interface (G1). What is found, and that nothing foreign is, is tested in
// apps/api/test/search.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };

const row = (id: string, title: string, extra: Partial<ViewTask> = {}): ViewTask => ({
  id,
  projectId: ID(5),
  columnId: ID(6),
  title,
  done: false,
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
  customer: null,
  projectName: "Kunden-Onboarding",
  role: "OWNER",
  ...extra,
});
const hit = (
  task: ViewTask,
  fields: SearchHit["fields"],
  snippet: SearchHit["snippet"],
): SearchHit => ({
  task,
  fields,
  snippet,
});
const routerProject: ProjectInfo = {
  id: ID(4),
  name: "Router-Rollout",
  kind: "LIST",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
};
const found: SearchResult = {
  query: "Router",
  projects: [routerProject],
  tasks: [
    hit(row(ID(1), "Router tauschen"), ["title"], null),
    hit(row(ID(2), "Netzwerk prüfen", { projectName: "Intern", role: "READ" }), ["description"], {
      field: "description",
      text: `Im Lager steht noch der alte ${S}Router${E} aus 2019.`,
    }),
    hit(row(ID(3), "Angebot einholen"), ["comment"], {
      field: "comment",
      text: `Der ${S}Router${E} kommt nächste Woche.`,
    }),
  ],
  notes: [
    {
      id: ID(8),
      projectId: ID(4),
      projectName: "Router-Rollout",
      title: "Zugänge",
      snippet: `Das Passwort des ${S}Router${E} liegt im Safe.`,
    },
  ],
  more: false,
};
const nothing = (query: string): SearchResult => ({
  query,
  projects: [],
  tasks: [],
  notes: [],
  more: false,
});

function searchApi(
  answers: Record<string, SearchResult>,
  extra: (call: MockCall) => { status?: number; body?: unknown } | undefined = () => undefined,
) {
  return mockApi({
    handler: (call) => {
      const custom = extra(call);
      if (custom) return custom;
      // The projects and lists of the user: the command search filters them itself.
      if (call.method === "GET" && call.path === "/projects") return { body: [routerProject] };
      if (call.method === "GET" && call.path.startsWith("/search?q=")) {
        const query = decodeURIComponent(call.path.slice("/search?q=".length));
        return { body: answers[query] ?? nothing(query) };
      }
      return undefined;
    },
  });
}
const searches = (calls: MockCall[]) =>
  calls.filter((call) => call.path.startsWith("/search")).map((call) => call.path);

/** The command search (V51), once it is open. */
async function palette() {
  return within(await screen.findByRole("dialog", { name: "Suchen und Befehle" }));
}
const field = (box: Awaited<ReturnType<typeof palette>>) =>
  box.getByRole("combobox", { name: "Suchen oder Befehl" });

describe("the search page (G1, V24)", () => {
  it("shows projects and tasks that were found, and where; it has no field of its own", async () => {
    searchApi({ Router: found });
    renderApp("/search?q=Router");

    expect(await screen.findByRole("heading", { level: 1, name: "Suche" })).toBeInTheDocument();
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Gefunden: 3 Aufgaben, 1 Projekt oder Liste, 1 Notiz.",
    );
    // No field in the content (V24): the header shows the text that was searched for.
    expect(
      screen.getByRole("main").querySelector("input:not([type=checkbox]), textarea"),
    ).toBeNull();
    expect(
      within(screen.getByRole("banner")).getByRole("button", { name: "Suchen: Router" }),
    ).toHaveTextContent("Router");

    const projects = screen.getByRole("region", { name: "Gefundene Projekte und Listen" });
    expect(within(projects).getByRole("link", { name: /Router-Rollout/ })).toHaveAttribute(
      "href",
      `/projects/${ID(4)}`,
    );
    expect(within(projects).getByRole("link", { name: /Router-Rollout/ })).toHaveTextContent(
      "Liste",
    );

    const tasks = screen.getByRole("region", { name: "Gefundene Aufgaben" });
    const items = within(tasks).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    // A hit in the title needs no snippet; the others say where the words stand.
    expect(items[0]).toHaveTextContent("Router tauschenKunden-Onboarding");
    expect(items[1]).toHaveTextContent(
      "Beschreibung: Im Lager steht noch der alte Router aus 2019.",
    );
    expect(items[2]).toHaveTextContent("Kommentar: Der Router kommt nächste Woche.");
    // The found words are marked.
    const marks = [...tasks.querySelectorAll("mark")].map((mark) => mark.textContent);
    expect(marks).toEqual(["Router", "Router"]);
    // Notes (C19) say where they lie and show the place in their text.
    const notes = screen.getByRole("region", { name: "Gefundene Notizen" });
    const hitNote = within(notes).getByRole("link");
    expect(hitNote).toHaveAttribute("href", `/projects/${ID(4)}/notes/${ID(8)}`);
    expect(hitNote).toHaveTextContent(
      "ZugängeRouter-RolloutDas Passwort des Router liegt im Safe.",
    );
    // Readers cannot check off from here either.
    expect(
      within(tasks).getByRole("checkbox", { name: "Erledigt: Netzwerk prüfen" }),
    ).toBeDisabled();
    expect(
      within(tasks).getByRole("checkbox", { name: "Erledigt: Router tauschen" }),
    ).toBeEnabled();
  });

  it("searches anew from the header: the command search opens with the text, „Alle Treffer anzeigen“ leads back", async () => {
    const user = userEvent.setup();
    const { calls } = searchApi({ Router: found });
    const { router } = renderApp("/search?q=Router");
    await user.click(await screen.findByRole("button", { name: "Suchen: Router" }));
    const box = await palette();
    expect(field(box)).toHaveValue("Router");
    await user.clear(field(box));
    await user.type(field(box), "  Drucker & Co  ");
    // Nothing else fits: "Alle Treffer anzeigen" is the only entry, and Enter takes it.
    expect(await box.findByRole("option", { name: "Alle Treffer anzeigen" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(router.state.location.search).toBe("?q=Drucker%20%26%20Co");
    });
    expect(await screen.findByText("Nichts gefunden für „Drucker & Co“.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Suchen und Befehle" })).not.toBeInTheDocument();
    expect(searches(calls)).toContain("/search?q=Drucker%20%26%20Co");
  });

  it("takes a new text from the address, e.g. when going back", async () => {
    searchApi({ Router: found });
    const { router } = renderApp("/search?q=Router");
    await screen.findByRole("button", { name: "Suchen: Router" });
    await router.navigate("/search?q=Drucker");
    expect(await screen.findByRole("button", { name: "Suchen: Drucker" })).toBeInTheDocument();
    expect(await screen.findByText("Nichts gefunden für „Drucker“.")).toBeInTheDocument();
  });

  it("shows the empty state when nothing is found, and searches again with „Andere Suche“ (V44)", async () => {
    const user = userEvent.setup();
    searchApi({ Router: found });
    renderApp("/search?q=Zebra");
    expect(await screen.findByRole("heading", { name: "Nichts gefunden" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "Für „Zebra“ gibt es keine Aufgabe und kein Projekt. Prüfe die Schreibweise oder versuche ein anderes Wort.",
      ),
    ).toBeInTheDocument();
    // Said aloud once, by the status line; the empty state says it to the eye.
    expect(screen.getByRole("main").querySelector("[role=status]")).toHaveTextContent(
      "Nichts gefunden für „Zebra“.",
    );
    await user.click(screen.getByRole("button", { name: "Andere Suche" }));
    const box = await palette();
    expect(field(box)).toHaveValue("Zebra");
    expect(field(box)).toHaveFocus();
  });

  it("asks nothing for an empty or too short text", async () => {
    const user = userEvent.setup();
    const { calls } = searchApi({});
    const first = renderApp("/search");
    // Without a text the page says how to search, and opens the command search.
    expect(await screen.findByRole("heading", { name: "Wonach suchst du?" })).toBeInTheDocument();
    expect(screen.getByRole("main").querySelector("[role=status]")).toBeEmptyDOMElement();
    await user.click(screen.getByRole("button", { name: "Suche öffnen" }));
    expect(field(await palette())).toHaveValue("");
    first.unmount();
    renderApp("/search?q=r");
    expect(await screen.findByText("Gib mindestens 2 Zeichen ein.")).toBeInTheDocument();
    expect(searches(calls)).toEqual([]);
  });

  it("says when there are more hits than shown, and when the search fails", async () => {
    searchApi({ Router: { ...found, more: true } }, (call) =>
      call.path.startsWith("/search?q=Kaputt")
        ? { status: 500, body: { statusCode: 500, code: "INTERNAL", message: "boom" } }
        : undefined,
    );
    const first = renderApp("/search?q=Router");
    expect(await screen.findByText(/Es gibt noch mehr Treffer/)).toBeInTheDocument();
    first.unmount();
    renderApp("/search?q=Kaputt");
    expect(await screen.findByText(/Das hat nicht geklappt/)).toBeInTheDocument();
  });

  it("opens a found task with the space bar as well as with Enter (V51)", async () => {
    const user = userEvent.setup();
    searchApi({ Router: found });
    const { router } = renderApp("/search?q=Router");
    const link = await screen.findByRole("link", { name: /Router tauschen/ });
    link.focus();
    await user.keyboard(" ");
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/tasks/${ID(1)}`);
    });
  });
});

describe("the command search (V51, G3)", () => {
  it("opens from the field in the header and finds tasks, projects and commands", async () => {
    const user = userEvent.setup();
    const { calls } = searchApi({ Router: found });
    const { router } = renderApp("/planned");
    const header = await screen.findByRole("banner");
    const open = await within(header).findByRole("button", { name: "Suchen" });
    // One area in the header, no field and no second button of its own (V20).
    expect(within(header).queryByRole("searchbox")).not.toBeInTheDocument();
    expect(open).toHaveAttribute("aria-keyshortcuts", "/ Control+K Meta+K");

    await user.click(open);
    const box = await palette();
    expect(field(box)).toHaveFocus();
    // Without a text: the commands, each with its key where it has one.
    expect(box.getByRole("option", { name: /Neue Aufgabe/ })).toHaveTextContent("N");
    expect(box.getByRole("option", { name: "Gehe zu Mein Tag" })).toBeInTheDocument();
    expect(searches(calls)).toEqual([]);

    await user.type(field(box), "Router");
    const tasks = within(await box.findByRole("group", { name: "Aufgaben" }));
    expect(tasks.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Router tauschenKunden-Onboarding",
      "Netzwerk prüfenIntern",
      "Angebot einholenKunden-Onboarding",
    ]);
    expect(
      within(box.getByRole("group", { name: "Projekte und Listen" })).getByRole("option", {
        name: /Router-Rollout/,
      }),
    ).toBeInTheDocument();
    // One question to the server for the whole word, after the pause in typing.
    expect(searches(calls)).toEqual(["/search?q=Router"]);
    // The arrows choose; the first entry is chosen at the start.
    expect(field(box)).toHaveAttribute(
      "aria-activedescendant",
      tasks.getAllByRole("option")[0]?.id,
    );
    await user.keyboard("{ArrowDown}{ArrowUp}{Enter}");
    // Enter opens the task, in the panel over the page it came from.
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/tasks/${ID(1)}`);
    });
    expect(screen.queryByRole("dialog", { name: "Suchen und Befehle" })).not.toBeInTheDocument();
  });

  it("runs a command: „Gehe zu Mein Tag“", async () => {
    const user = userEvent.setup();
    searchApi({});
    const { router } = renderApp("/planned");
    await user.click(await screen.findByRole("button", { name: "Suchen" }));
    const box = await palette();
    await user.type(field(box), "mein tag");
    expect(box.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Gehe zu Mein Tag",
      "Alle Treffer anzeigen",
    ]);
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/my-day");
    });
  });

  it("leaves the focus on the page after „Gehe zu …“, and on the opener after a switch (review of step 5)", async () => {
    const user = userEvent.setup();
    searchApi({});
    renderApp("/planned");
    const open = await screen.findByRole("button", { name: "Suchen" });
    await user.click(open);
    await user.type(field(await palette()), "mein tag");
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(document.getElementById("main")).toHaveFocus();
    });
    await user.click(open);
    await user.type(field(await palette()), "dunkel");
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(open).toHaveFocus();
    });
  });

  it("closes with Escape; the focus goes back to where it was", async () => {
    const user = userEvent.setup();
    searchApi({});
    renderApp("/planned");
    const open = await screen.findByRole("button", { name: "Suchen" });
    await user.click(open);
    await palette();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Suchen und Befehle" })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(open).toHaveFocus();
    });
  });

  it("closes with the X as well (V73)", async () => {
    const user = userEvent.setup();
    searchApi({});
    renderApp("/planned");
    const open = await screen.findByRole("button", { name: "Suchen" });
    await user.click(open);
    await palette();
    await user.click(screen.getByRole("button", { name: "Schließen" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Suchen und Befehle" })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(open).toHaveFocus();
    });
  });

  it("opens with the key '/', but not while something is being typed", async () => {
    const user = userEvent.setup();
    searchApi({});
    renderApp("/planned");
    await screen.findByRole("button", { name: "Suchen" });
    await user.keyboard("/");
    const box = await palette();
    expect(field(box)).toHaveFocus();
    // In its field the key is a character like any other.
    await user.keyboard("a/b");
    expect(field(box)).toHaveValue("a/b");
    expect(screen.getAllByRole("dialog", { name: "Suchen und Befehle" })).toHaveLength(1);
    await user.keyboard("{Escape}");
    // In any other field as well.
    const other = document.createElement("input");
    document.body.append(other);
    other.focus();
    await user.keyboard("/");
    expect(screen.queryByRole("dialog", { name: "Suchen und Befehle" })).not.toBeInTheDocument();
    expect(other).toHaveValue("/");
    other.remove();
  });

  it("opens with Ctrl+K and Cmd+K, also from a field", async () => {
    const user = userEvent.setup();
    searchApi({});
    renderApp("/planned");
    await screen.findByRole("button", { name: "Suchen" });
    const other = document.createElement("input");
    document.body.append(other);
    other.focus();
    await user.keyboard("{Control>}k{/Control}");
    await palette();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Suchen und Befehle" })).not.toBeInTheDocument();
    });
    await user.keyboard("{Meta>}k{/Meta}");
    await palette();
    other.remove();
  });

  it("leaves '/' and 'N' alone while keys of one letter are off; Ctrl+K still works (W5)", async () => {
    const user = userEvent.setup();
    searchApi({}, (call) =>
      call.method === "GET" && call.path === "/auth/me"
        ? { body: { ...TEST_USER, singleKeyShortcuts: false } }
        : undefined,
    );
    renderApp("/planned");
    const opener = await screen.findByRole("button", { name: "Suchen" });
    // The key is not shown next to the search either.
    expect(opener.querySelector("kbd")).not.toBeVisible();
    await user.keyboard("/");
    await user.keyboard("n");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.keyboard("{Control>}k{/Control}");
    const box = await palette();
    const newTask = box.getByRole("option", { name: /Neue Aufgabe/ });
    expect(newTask.querySelector("kbd")).toBeNull();
  });

  it("opens with the key '/' also while a box or a button has the focus (review of step 2)", async () => {
    const user = userEvent.setup();
    searchApi({});
    renderApp("/planned");
    await screen.findByRole("button", { name: "Suchen" });
    // A task was just ticked off, or a view chosen: the focus stands on a box that takes no
    // text. The key is still the way to the search.
    const box = document.createElement("input");
    box.type = "checkbox";
    document.body.append(box);
    box.focus();
    await user.keyboard("/");
    await palette();
    box.remove();
  });

  it("leaves the key '/' alone while a menu or a list is open, or when a control took it", async () => {
    const user = userEvent.setup();
    searchApi({});
    renderApp("/planned");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    // A menu is open: its letters belong to the menu.
    await user.click(within(nav).getByRole("button", { name: "Neu" }));
    await screen.findByRole("menu");
    await user.keyboard("/");
    expect(screen.queryByRole("dialog", { name: "Suchen und Befehle" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });

    // A control that handles the key itself (a select opens on a typed letter) keeps it.
    const taken = document.createElement("button");
    taken.addEventListener("keydown", (event) => {
      event.preventDefault();
    });
    document.body.append(taken);
    taken.focus();
    await user.keyboard("/");
    expect(screen.queryByRole("dialog", { name: "Suchen und Befehle" })).not.toBeInTheDocument();
    taken.remove();

    // With nothing in the way it works.
    await user.keyboard("/");
    await palette();
  });
});

describe("the key „N“ (V51, G3)", () => {
  it("opens „Neue Aufgabe“, but not while something is being typed", async () => {
    const user = userEvent.setup();
    searchApi({});
    renderApp("/planned");
    await screen.findByRole("button", { name: "Suchen" });
    // In a field "n" is a letter.
    const other = document.createElement("textarea");
    document.body.append(other);
    other.focus();
    await user.keyboard("n");
    expect(other).toHaveValue("n");
    expect(screen.queryByRole("dialog", { name: "Neue Aufgabe" })).not.toBeInTheDocument();
    other.remove();
    // Elsewhere it opens the quick entry.
    await user.keyboard("n");
    expect(await screen.findByRole("dialog", { name: "Neue Aufgabe" })).toBeInTheDocument();
  });

  it("is a command of the command search, too", async () => {
    const user = userEvent.setup();
    searchApi({});
    renderApp("/planned");
    await screen.findByRole("button", { name: "Suchen" });
    await user.keyboard("/");
    const box = await palette();
    await user.type(field(box), "neue");
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog", { name: "Neue Aufgabe" })).toBeInTheDocument();
  });
});
