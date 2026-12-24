import type { FolderInfo, ProjectInfo } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { type MockCall, mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose, offered } from "@/test/select";

// Lists and folders in the interface (B5, B6). The rules (who sees which folder, what a folder
// may hold) are tested in apps/api/test/folders.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${n}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };

const project = (id: string, name: string, extra: Partial<ProjectInfo> = {}): ProjectInfo => ({
  id,
  name,
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner: anna,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  ...extra,
});
const onboarding = project(ID(1), "Kunden-Onboarding", { visibility: "TEAM" });
const shopping = project(ID(2), "Einkauf", { kind: "LIST" });
const notes = project(ID(3), "Notizen", { kind: "LIST" });

const folder = (id: string, name: string, extra: Partial<FolderInfo> = {}): FolderInfo => ({
  id,
  name,
  collapsed: false,
  projectIds: [],
  ...extra,
});
const home = folder(ID(7), "Privat", { projectIds: [shopping.id] });
const work = folder(ID(8), "Arbeit", { collapsed: true, projectIds: [onboarding.id] });

function foldersApi(
  options: {
    folders?: FolderInfo[];
    extra?: (call: MockCall) => { status?: number; body?: unknown } | undefined;
  } = {},
) {
  let folders = options.folders ?? [home, work];
  return mockApi({
    handler: (call) => {
      const custom = options.extra?.(call);
      if (custom) return custom;
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: [shopping, onboarding, notes] };
        if (call.path === "/folders") return { body: folders };
        const one = [shopping, onboarding, notes].find(
          (entry) => call.path === `/projects/${entry.id}`,
        );
        if (one) return { body: { ...one, shares: [] } };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
        return undefined;
      }
      if (call.path === "/folders" && call.method === "POST") {
        folders = [...folders, folder(ID(9), (call.body as { name: string }).name)];
        return { status: 201, body: folders };
      }
      if (call.path.startsWith("/folders/") && call.method === "PATCH") {
        const changes = call.body as Partial<FolderInfo> & { position?: number };
        const id = call.path.slice("/folders/".length);
        const { position, ...fields } = changes;
        folders = folders.map((entry) => (entry.id === id ? { ...entry, ...fields } : entry));
        if (position !== undefined) {
          const moved = folders.find((entry) => entry.id === id);
          const others = folders.filter((entry) => entry.id !== id);
          folders = moved
            ? [...others.slice(0, position), moved, ...others.slice(position)]
            : folders;
        }
        return { body: folders };
      }
      if (call.path.startsWith("/folders/") && call.method === "DELETE") {
        folders = folders.filter((entry) => !call.path.endsWith(entry.id));
        return { body: folders };
      }
      if (call.method === "PUT" && call.path.endsWith("/folder")) {
        const projectId = call.path.split("/")[2] ?? "";
        const { folderId } = call.body as { folderId: string | null };
        folders = folders.map((entry) => ({
          ...entry,
          projectIds: [
            ...entry.projectIds.filter((id) => id !== projectId),
            ...(entry.id === folderId ? [projectId] : []),
          ],
        }));
        return { body: folders };
      }
      return undefined;
    },
  });
}

describe("folders in the sidebar (B5)", () => {
  it("groups projects and lists; what is in no folder stands below", async () => {
    foldersApi();
    renderApp("/planned");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    const section = within(nav).getByRole("region", { name: "Projekte und Listen" });

    // The open folder shows its list; the closed one hides its project.
    const open = await within(section).findByRole("button", { name: "Ordner Privat" });
    expect(open).toHaveAttribute("aria-expanded", "true");
    expect(within(section).getByRole("link", { name: "Einkauf" })).toBeVisible();
    const closed = within(section).getByRole("button", { name: "Ordner Arbeit" });
    expect(closed).toHaveAttribute("aria-expanded", "false");
    expect(
      within(section).queryByRole("link", { name: "Kunden-Onboarding" }),
    ).not.toBeInTheDocument();
    // In no folder: listed after the folders.
    expect(within(section).getByRole("link", { name: "Notizen" })).toBeVisible();
    // The heading is the way to the page of all projects and lists (V22); below it the rows.
    expect(
      within(section)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Projekte und Listen", "Einkauf", "Notizen"]);
  });

  it("keeps creating and arranging behind one plus next to the heading (U9)", async () => {
    const user = userEvent.setup();
    foldersApi();
    const { router } = renderApp("/planned");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    const section = within(nav).getByRole("region", { name: "Projekte und Listen" });
    await within(section).findByRole("link", { name: "Notizen" });

    // By keyboard: Enter opens the menu, the arrows walk it, Enter follows the entry.
    const plus = within(section).getByRole("button", { name: "Neu" });
    plus.focus();
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((entry) => [entry.textContent, entry.getAttribute("href")]),
    ).toEqual([
      // Only what creates something (V22).
      ["Neues Projekt", "/projects/new"],
      ["Neue Liste", "/lists/new"],
      ["Neuer Ordner", "/folders?neu=ordner"],
    ]);
    await waitFor(() => {
      expect(within(menu).getByRole("menuitem", { name: "Neues Projekt" })).toHaveFocus();
    });
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(within(menu).getByRole("menuitem", { name: "Neuer Ordner" })).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/folders");
    });
    // The page of the folders opens with the dialog for a new folder, the keyboard in its
    // field (V12, V22).
    expect(await screen.findByRole("dialog", { name: "Ordner anlegen" })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Name des neuen Ordners" })).toHaveFocus();
    });
    // Escape closes the dialog; the address forgets that it was asked for.
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(router.state.location.search).toBe("");
    // Arranging folders and the archived projects are reached through the heading.
    expect(within(section).getByRole("link", { name: "Projekte und Listen" })).toHaveAttribute(
      "href",
      "/projects",
    );
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    // Escape closes it and gives the focus back to the plus.
    await user.click(within(section).getByRole("button", { name: "Neu" }));
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Neu" })).toHaveFocus();
  });

  it("opens and closes a folder, and remembers it in the account", async () => {
    const user = userEvent.setup();
    const { calls } = foldersApi();
    renderApp("/planned");
    const closed = await screen.findByRole("button", { name: "Ordner Arbeit" });
    await user.click(closed);
    expect(closed).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByRole("link", { name: "Kunden-Onboarding" })).toBeVisible();
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/folders/${work.id}`,
      body: { collapsed: false },
    });

    await user.click(screen.getByRole("button", { name: "Ordner Privat" }));
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/folders/${home.id}`,
      body: { collapsed: true },
    });
    await waitFor(() => {
      expect(screen.queryByRole("link", { name: "Einkauf" })).not.toBeInTheDocument();
    });
  });

  it("shows in an empty folder how to fill it: the menu of the folder (V63)", async () => {
    const user = userEvent.setup();
    foldersApi({ folders: [folder(ID(7), "Leerer Ordner")] });
    renderApp("/planned");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    expect(within(nav).queryByText("Leer")).not.toBeInTheDocument();
    await user.click(
      await within(nav).findByRole("button", { name: "Projekt oder Liste anlegen: Leerer Ordner" }),
    );
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Neues Projekt hier" })).toHaveAttribute(
      "href",
      `/projects/new?ordner=${ID(7)}`,
    );
    expect(within(menu).getByRole("menuitem", { name: "Neue Liste hier" })).toHaveAttribute(
      "href",
      `/lists/new?ordner=${ID(7)}`,
    );
    expect(within(menu).getByRole("menuitem", { name: "Umbenennen" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Ordner verwalten" })).toHaveAttribute(
      "href",
      "/folders",
    );
  });

  it("has a menu at every folder, and renames it there (V63)", async () => {
    const user = userEvent.setup();
    const { calls } = foldersApi({ folders: [folder(ID(7), "Fruit")] });
    renderApp("/planned");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    await user.click(await within(nav).findByRole("button", { name: "Menü des Ordners Fruit" }));
    await user.click(await screen.findByRole("menuitem", { name: "Umbenennen" }));
    const dialog = await screen.findByRole("dialog", { name: "Ordner umbenennen" });
    const field = within(dialog).getByRole("textbox", { name: "Name des Ordners" });
    expect(field).toHaveValue("Fruit");
    await user.clear(field);
    await user.type(field, "Obst");
    await user.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PATCH",
        path: `/folders/${ID(7)}`,
        body: { name: "Obst" },
      });
    });
  });
});

describe("the page Ordner (B5)", () => {
  /** Opens the menu of a row and chooses an entry. */
  const pick = async (user: ReturnType<typeof userEvent.setup>, menu: string, entry: string) => {
    await user.click(await screen.findByRole("button", { name: menu }));
    await user.click(await screen.findByRole("menuitem", { name: entry }));
  };
  const names = () =>
    within(screen.getByRole("list", { name: "Ordner" }))
      .getAllByRole("button", { name: /^Name ändern: / })
      .map((button) => button.textContent);

  it("shows the list first and creates a folder in a dialog (V12)", async () => {
    const user = userEvent.setup();
    const { calls } = foldersApi();
    renderApp("/folders");
    expect(await screen.findByRole("heading", { level: 1, name: "Ordner" })).toBeInTheDocument();
    await screen.findByRole("list", { name: "Ordner" });
    // No form is open on the page.
    expect(within(screen.getByRole("main")).queryByRole("textbox")).not.toBeInTheDocument();
    const open = screen.getByRole("button", { name: "Ordner anlegen" });
    expect(open).toBeEnabled();
    await user.click(open);
    const dialog = await screen.findByRole("dialog", { name: "Ordner anlegen" });
    const field = within(dialog).getByRole("textbox", { name: "Name des neuen Ordners" });
    expect(field).toHaveFocus();
    // An empty name says so at the field.
    await user.keyboard("{Enter}");
    expect(field).toHaveAccessibleDescription("Bitte gib einen Namen ein.");
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    await user.type(field, "Verein{Enter}");
    expect(calls).toContainEqual({ method: "POST", path: "/folders", body: { name: "Verein" } });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(await screen.findByRole("button", { name: "Name ändern: Verein" })).toBeInTheDocument();
    // The focus is back on the button that opened the dialog.
    expect(open).toHaveFocus();
  });

  it("renames a folder in its row, moves it from the menu and deletes it after a question", async () => {
    const user = userEvent.setup();
    const { calls } = foldersApi();
    renderApp("/folders");
    const main = await screen.findByRole("main");

    // The first folder cannot go up, the last one not down: the entries say so.
    await user.click(await within(main).findByRole("button", { name: "Menü für Privat" }));
    expect(await screen.findByRole("menuitem", { name: "Nach oben" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("menuitem", { name: "Nach unten" })).not.toHaveAttribute(
      "aria-disabled",
    );
    await user.keyboard("{Escape}");
    expect(calls.filter((call) => call.method === "PATCH")).toEqual([]);
    expect(
      within(main).getByRole("button", { name: "Einträge von Privat wählen, 1 Eintrag" }),
    ).toBeVisible();

    // The name is changed right in the row: a click, the new name, Enter.
    await user.click(within(main).getByRole("button", { name: "Name ändern: Privat" }));
    const name = within(main).getByRole("textbox", { name: "Name des Ordners Privat" });
    expect(name).toHaveFocus();
    await user.keyboard("Zuhause{Enter}");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/folders/${home.id}`,
      body: { name: "Zuhause" },
    });
    // The focus is back on the name.
    await waitFor(() => {
      expect(within(main).getByRole("button", { name: "Name ändern: Zuhause" })).toHaveFocus();
    });

    await pick(user, "Menü für Zuhause", "Nach unten");
    expect(calls).toContainEqual({
      method: "PATCH",
      path: `/folders/${home.id}`,
      body: { position: 1 },
    });
    await waitFor(() => {
      expect(names()).toEqual(["Arbeit", "Zuhause"]);
    });
    // The menu that moved the folder keeps the focus, at its new place.
    await waitFor(() => {
      expect(within(main).getByRole("button", { name: "Menü für Zuhause" })).toHaveFocus();
    });

    // Deleting asks once, and says what happens to what lies in the folder.
    await pick(user, "Menü für Arbeit", "Löschen");
    const question = await screen.findByRole("alertdialog", { name: "Ordner „Arbeit“ löschen?" });
    expect(within(question).getByText(/bleiben erhalten/)).toBeInTheDocument();
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await user.click(within(question).getByRole("button", { name: "Löschen" }));
    expect(calls).toContainEqual({
      method: "DELETE",
      path: `/folders/${work.id}`,
      body: undefined,
    });
    await waitFor(() => {
      expect(names()).toEqual(["Zuhause"]);
    });
    // The row is gone: the focus is on the button for a new folder.
    await waitFor(() => {
      expect(within(main).getByRole("button", { name: "Ordner anlegen" })).toHaveFocus();
    });
  });

  it("fills a folder right there: every project and list has a box (U10)", async () => {
    const user = userEvent.setup();
    const { calls } = foldersApi();
    renderApp("/folders");
    const toggle = await screen.findByRole("button", {
      name: "Einträge von Privat wählen, 1 Eintrag",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    // Closed until asked for: the boxes stand in a popup at the row (V12).
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    const entries = within(
      within(await screen.findByRole("dialog", { name: "In „Privat“ liegen" })).getByRole("group", {
        name: "In „Privat“ liegen",
      }),
    );
    // All projects and lists by name; what lies elsewhere says where.
    expect(
      entries.getAllByRole("checkbox").map((box) => box.closest("label")?.textContent),
    ).toEqual([
      "Einkauf · Liste",
      "Kunden-Onboarding · Projekt · liegt in „Arbeit“",
      "Notizen · Liste",
    ]);
    expect(entries.getByRole("checkbox", { name: /^Einkauf/ })).toBeChecked();
    const notes = entries.getByRole("checkbox", { name: /^Notizen/ });
    expect(notes).not.toBeChecked();

    // Checking puts it in; the box keeps the focus and the counter follows.
    await user.click(notes);
    expect(calls).toContainEqual({
      method: "PUT",
      path: `/projects/${ID(3)}/folder`,
      body: { folderId: home.id },
    });
    await waitFor(() => {
      expect(notes).toBeChecked();
    });
    expect(notes).toHaveFocus();
    expect(toggle).toHaveAccessibleName("Einträge von Privat wählen, 2 Einträge");
    // An entry of another folder moves over: a project lies in one folder at a time.
    const onboardingBox = entries.getByRole("checkbox", { name: /^Kunden-Onboarding/ });
    await user.click(onboardingBox);
    await waitFor(() => {
      expect(onboardingBox).toBeChecked();
    });
    expect(onboardingBox.closest("label")).toHaveTextContent("Kunden-Onboarding · Projekt");
    expect(
      screen.getByRole("button", { name: "Einträge von Arbeit wählen, 0 Einträge" }),
    ).toBeInTheDocument();
    // The sidebar shows them in the folder.
    const nav = screen.getByRole("navigation", { name: "Hauptmenü" });
    const inMenu = within(nav).getByRole("button", { name: "Ordner Privat" }).closest("li");
    expect(
      within(inMenu ?? nav)
        .getAllByRole("link")
        .map((link) => link.textContent)
        // The server sorts by name; this stand-in appends.
        .sort(),
    ).toEqual(["Einkauf", "Kunden-Onboarding", "Notizen"]);

    // Unchecking takes it out again.
    await user.click(entries.getByRole("checkbox", { name: /^Einkauf/ }));
    expect(calls).toContainEqual({
      method: "PUT",
      path: `/projects/${ID(2)}/folder`,
      body: { folderId: null },
    });
    await waitFor(() => {
      expect(entries.getByRole("checkbox", { name: /^Einkauf/ })).not.toBeChecked();
    });
  });

  it("names the limit when there are too many folders", async () => {
    const user = userEvent.setup();
    foldersApi({
      extra: (call) =>
        call.method === "POST"
          ? { status: 400, body: { statusCode: 400, code: "TOO_MANY_FOLDERS", message: "max" } }
          : undefined,
    });
    renderApp("/folders");
    await user.click(await screen.findByRole("button", { name: "Ordner anlegen" }));
    const dialog = await screen.findByRole("dialog", { name: "Ordner anlegen" });
    await user.type(
      within(dialog).getByRole("textbox", { name: "Name des neuen Ordners" }),
      "Reisen{Enter}",
    );
    // The reason stands in the dialog, which stays open with what was typed.
    expect(
      await within(dialog).findByText("Mehr als 50 Ordner sind nicht möglich."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("textbox", { name: "Name des neuen Ordners" })).toHaveValue(
      "Reisen",
    );
  });

  it("says so when there are none, and when a name is taken", async () => {
    const user = userEvent.setup();
    foldersApi({
      folders: [],
      extra: (call) =>
        call.method === "POST"
          ? { status: 409, body: { statusCode: 409, code: "NAME_TAKEN", message: "taken" } }
          : undefined,
    });
    renderApp("/folders");
    // The empty state: what is the case, one sentence, and the way to the first folder.
    expect(await screen.findByRole("heading", { name: "Noch kein Ordner" })).toBeInTheDocument();
    expect(screen.getByText("Ordner sammeln Projekte und Listen im Menü.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Neuer Ordner" }));
    await screen.findByRole("dialog", { name: "Ordner anlegen" });
    expect(screen.getByRole("textbox", { name: "Name des neuen Ordners" })).toHaveFocus();
    await user.type(
      screen.getByRole("textbox", { name: "Name des neuen Ordners" }),
      "Privat{Enter}",
    );
    expect(
      await screen.findByText("Dieser Name oder dieses Kürzel wird schon verwendet."),
    ).toBeInTheDocument();
  });
});

describe("the folder of a project or list (B5)", () => {
  it("is chosen on its page, and can be none", async () => {
    const user = userEvent.setup();
    const { calls } = foldersApi();
    renderApp(`/projects/${shopping.id}/settings`);

    const select = await screen.findByRole("combobox", { name: "Ordner dieses Eintrags" });
    await waitFor(() => {
      expect(select).toHaveAttribute("data-value", home.id);
    });
    expect(await offered(user, select)).toEqual(["Kein Ordner", "Privat", "Arbeit"]);
    await choose(user, select, "Arbeit");
    expect(calls).toContainEqual({
      method: "PUT",
      path: `/projects/${shopping.id}/folder`,
      body: { folderId: work.id },
    });
    await waitFor(() => {
      expect(select).toHaveAttribute("data-value", work.id);
    });
    await choose(user, select, "Kein Ordner");
    expect(calls).toContainEqual({
      method: "PUT",
      path: `/projects/${shopping.id}/folder`,
      body: { folderId: null },
    });
    expect(screen.getByRole("link", { name: "Ordner verwalten" })).toHaveAttribute(
      "href",
      "/folders",
    );
  });

  it("names the kind of the entry", async () => {
    foldersApi();
    renderApp(`/projects/${shopping.id}/settings`);
    const term = await screen.findByText("Art");
    expect(term.nextElementSibling).toHaveTextContent("Liste");
  });
});

describe("a new list (B5)", () => {
  it("is created from the plus in the sidebar, private at first", async () => {
    const user = userEvent.setup();
    const { calls } = foldersApi({
      extra: (call) =>
        call.method === "POST" && call.path === "/projects"
          ? { status: 201, body: notes }
          : undefined,
    });
    const { router } = renderApp("/planned");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    await user.click(within(nav).getByRole("button", { name: "Neu" }));
    await user.click(await screen.findByRole("menuitem", { name: "Neue Liste" }));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Neue Liste" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /^Liste/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /^Privat/ })).toBeChecked();
    await user.type(screen.getByRole("textbox", { name: "Name der Liste" }), "Notizen");
    await user.click(screen.getByRole("button", { name: "Liste anlegen" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: "/projects",
      body: { name: "Notizen", visibility: "PRIVATE", customerId: null, kind: "LIST", color: null },
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${notes.id}`);
    });
  });

  it("can still be turned into a project before it is created", async () => {
    const user = userEvent.setup();
    foldersApi();
    renderApp("/lists/new");
    await user.click(await screen.findByRole("radio", { name: /^Projekt/ }));
    expect(screen.getByRole("textbox", { name: "Name des Projekts" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Projekt anlegen" })).toBeInTheDocument();
  });
});

describe("into a folder right away (V63)", () => {
  const created = project(ID(5), "Obstkorb");
  const withCreate = (call: MockCall) =>
    call.method === "POST" && call.path === "/projects"
      ? { status: 201, body: created }
      : call.method === "GET" && call.path === `/projects/${created.id}`
        ? { body: { ...created, shares: [] } }
        : undefined;

  it("creates a project in the folder whose menu led to the form", async () => {
    const user = userEvent.setup();
    const { calls } = foldersApi({ extra: withCreate });
    renderApp(`/projects/new?ordner=${home.id}`);
    const field = await screen.findByRole("combobox", { name: "Ordner" });
    await waitFor(() => {
      expect(field).toHaveTextContent("Privat");
    });
    await user.type(screen.getByRole("textbox", { name: "Name des Projekts" }), "Obstkorb");
    await user.click(screen.getByRole("button", { name: "Projekt anlegen" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PUT",
        path: `/projects/${created.id}/folder`,
        body: { folderId: home.id },
      });
    });
  });

  it("offers the field, set to no folder, and puts the project nowhere without a choice", async () => {
    const user = userEvent.setup();
    const { calls } = foldersApi({ extra: withCreate });
    renderApp("/lists/new");
    const field = await screen.findByRole("combobox", { name: "Ordner" });
    expect(field).toHaveTextContent("Kein Ordner");
    expect(await offered(user, field)).toEqual(["Kein Ordner", "Privat", "Arbeit"]);
    await user.keyboard("{Escape}");
    await choose(user, field, "Arbeit");
    await user.type(screen.getByRole("textbox", { name: "Name der Liste" }), "Obstkorb");
    await user.click(screen.getByRole("button", { name: "Liste anlegen" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PUT",
        path: `/projects/${created.id}/folder`,
        body: { folderId: work.id },
      });
    });
  });

  it("moves a project into a folder from its menu, with the way back", async () => {
    const user = userEvent.setup();
    const { calls } = foldersApi({
      extra: (call) =>
        call.method === "GET" && call.path === `/projects/${notes.id}/board`
          ? { body: { columns: [], tasks: [] } }
          : undefined,
    });
    renderApp(`/projects/${notes.id}`);
    await user.click(await screen.findByRole("button", { name: "Menü der Liste" }));
    await user.click(await screen.findByRole("menuitem", { name: "In Ordner verschieben" }));
    const dialog = await screen.findByRole("dialog", {
      name: "„Notizen“ in einen Ordner verschieben",
    });
    await choose(user, within(dialog).getByRole("combobox", { name: "Ordner" }), "Privat");
    await user.click(within(dialog).getByRole("button", { name: "Verschieben" }));
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PUT",
        path: `/projects/${notes.id}/folder`,
        body: { folderId: home.id },
      });
    });
    // The short notice says so and takes it back.
    const said = await screen.findByText("„Notizen“ liegt jetzt in „Privat“.");
    const notice = said.closest<HTMLElement>("[data-undo]");
    if (!notice) throw new Error("no notice");
    await user.click(within(notice).getByRole("button", { name: "Rückgängig" }));
    await waitFor(() => {
      expect(calls.filter((call) => call.method === "PUT").at(-1)).toEqual({
        method: "PUT",
        path: `/projects/${notes.id}/folder`,
        body: { folderId: null },
      });
    });
  });

  it("says in „Einträge“ what to do and leads to a new project in the folder", async () => {
    const user = userEvent.setup();
    foldersApi({ folders: [folder(ID(9), "Fruit")] });
    renderApp("/folders");
    await user.click(
      await screen.findByRole("button", { name: "Einträge von Fruit wählen, 0 Einträge" }),
    );
    const popup = await screen.findByRole("dialog", { name: "In „Fruit“ liegen" });
    expect(
      within(popup).getByText(
        "Kreuze an, was in diesen Ordner gehört, oder lege gleich etwas darin an.",
      ),
    ).toBeVisible();
    expect(within(popup).getByRole("link", { name: "Neues Projekt hier" })).toHaveAttribute(
      "href",
      `/projects/new?ordner=${ID(9)}`,
    );
  });

  it("drops the sentence about no projects while a folder shows the way", async () => {
    mockApi({
      handler: (call) =>
        call.method === "GET" && call.path === "/projects"
          ? { body: [] }
          : call.method === "GET" && call.path === "/folders"
            ? { body: [folder(ID(9), "Fruit")] }
            : undefined,
    });
    renderApp("/planned");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    expect(
      await within(nav).findByRole("button", { name: "Projekt oder Liste anlegen: Fruit" }),
    ).toBeInTheDocument();
    expect(within(nav).queryByText("Noch keine Projekte oder Listen.")).not.toBeInTheDocument();
  });
});
