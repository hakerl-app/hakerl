import type { BoardInfo, ProjectDetails, ProjectInfo } from "@hakerl/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// Archiving and copying a project in the interface (C5). The rules themselves (who may do
// what, what a copy takes along) are tested in apps/api/test/project-archive-copy.http.spec.ts.

const ID = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
const anna = { id: TEST_USER.id, name: "Anna Kern", initials: "AK" };
const max = { id: ID(2), name: "Max Steiner", initials: "MS" };

const base: ProjectDetails = {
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
const empty: BoardInfo = {
  columns: [{ id: ID(6), name: "Aufgaben", position: 0, done: false }],
  tasks: [],
};
const ARCHIVED_AT = "2026-11-20T10:00:00.000Z";
const BANNER = "Dieses Projekt ist archiviert. Es lässt sich nur lesen.";

/** A server that knows one project and archives, restores and copies it. */
function archiveApi(
  start: Partial<ProjectDetails> = {},
  copyAnswer?: { status: number; body: unknown },
) {
  let project: ProjectDetails = { ...base, ...start };
  const copy: ProjectInfo = { ...base, id: ID(9), name: "Die Kopie" };
  return mockApi({
    handler: (call) => {
      const own = `/projects/${project.id}`;
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: project.archivedAt ? [] : [project] };
        if (call.path === "/projects?archived=true") {
          return { body: project.archivedAt ? [project] : [] };
        }
        if (call.path === own) return { body: project };
        if (call.path === `/projects/${copy.id}`) return { body: { ...copy, shares: [] } };
        if (call.path.endsWith("/board")) return { body: empty };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
        return undefined;
      }
      if (call.method === "POST" && call.path === `${own}/archive`) {
        // In the archive everybody reads only, the owner too.
        project = { ...project, archivedAt: ARCHIVED_AT, role: "READ" };
        return { body: project };
      }
      if (call.method === "POST" && call.path === `${own}/restore`) {
        project = { ...project, archivedAt: null, role: "OWNER" };
        return { body: project };
      }
      if (call.method === "POST" && call.path === `${own}/copy`) {
        return copyAnswer ?? { status: 201, body: copy };
      }
      return undefined;
    },
  });
}

type User = ReturnType<typeof userEvent.setup>;
/** Opens the menu of the project in the header (U4) and gives its entries. */
async function openMenu(user: User) {
  await user.click(await screen.findByRole("button", { name: "Menü des Projekts" }));
  return within(await screen.findByRole("menu"));
}
/** The names of the entries of the open menu, then closes it. */
async function menuEntries(user: User) {
  const menu = await openMenu(user);
  const names = menu.getAllByRole("menuitem").map((entry) => entry.textContent);
  await user.keyboard("{Escape}");
  await waitFor(() => {
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
  return names;
}
const openCopy = async (user: User) => {
  await user.click((await openMenu(user)).getByRole("menuitem", { name: "Kopieren …" }));
};

describe("exporting a project (F1)", () => {
  it("offers the project as CSV and as JSON, as plain downloads, to readers too", async () => {
    const user = userEvent.setup();
    archiveApi({ owner: max, role: "READ" });
    renderApp(`/projects/${base.id}`);
    const menu = await openMenu(user);
    const csv = menu.getByRole("menuitem", { name: "Als CSV exportieren" });
    expect(csv).toHaveAttribute("href", `/api/projects/${base.id}/export?format=csv`);
    expect(csv).toHaveAttribute("download");
    const json = menu.getByRole("menuitem", { name: "Als JSON exportieren" });
    expect(json).toHaveAttribute("href", `/api/projects/${base.id}/export?format=json`);
    expect(json).toHaveAttribute("download");
  });
});

describe("archiving a project (C5)", () => {
  it("archives in two steps; the notice takes the focus and offers the way back", async () => {
    const user = userEvent.setup();
    const { calls } = archiveApi();
    renderApp(`/projects/${base.id}`);
    // Everything about the project itself is in its menu in the header.
    expect(await menuEntries(user)).toEqual([
      "Neue Spalte",
      "Als Favorit anheften",
      "Übersicht",
      "Notizen",
      "Einstellungen",
      "Archiv",
      "Papierkorb",
      "Drucken",
      "Als CSV exportieren",
      "Als JSON exportieren",
      "Kopieren …",
      "Als Vorlage speichern",
      "Projekt archivieren",
    ]);
    expect(screen.queryByText(BANNER)).not.toBeInTheDocument();

    await user.click((await openMenu(user)).getByRole("menuitem", { name: "Projekt archivieren" }));
    // Archiving asks once more, and says what it means.
    const question = await screen.findByRole("alertdialog", {
      name: "„Kunden-Onboarding“ archivieren?",
    });
    expect(question).toHaveAccessibleDescription(/nur noch lesen/);
    expect(calls.some((call) => call.path.endsWith("/archive"))).toBe(false);
    await user.click(within(question).getByRole("button", { name: "Wirklich archivieren" }));
    expect(calls).toContainEqual({ method: "POST", path: `/projects/${base.id}/archive` });

    // The notice at the top says so in words and has the focus; the button that archived is gone.
    const banner = await screen.findByText(BANNER);
    await waitFor(() => {
      expect(banner.closest("[tabindex]")).toHaveFocus();
    });
    // Read only: the menu offers what a reader may do, and nothing is added.
    expect(await menuEntries(user)).toEqual([
      "Übersicht",
      "Notizen",
      "Einstellungen",
      "Archiv",
      "Drucken",
      "Als CSV exportieren",
      "Als JSON exportieren",
      "Kopieren …",
      "Als Vorlage speichern",
    ]);
    expect(screen.queryByRole("textbox", { name: "Neue Aufgabe" })).not.toBeInTheDocument();
    // Off the sidebar.
    const nav = screen.getByRole("navigation", { name: "Hauptmenü" });
    await waitFor(() => {
      expect(
        within(nav).queryByRole("link", { name: "Kunden-Onboarding" }),
      ).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Wiederherstellen" }));
    expect(calls).toContainEqual({ method: "POST", path: `/projects/${base.id}/restore` });
    const restored = await screen.findByText("„Kunden-Onboarding“ ist wiederhergestellt.");
    expect(restored).toHaveAttribute("role", "status");
    await waitFor(() => {
      expect(screen.queryByText(BANNER)).not.toBeInTheDocument();
    });
    expect(restored.closest("[tabindex]")).toHaveFocus();
    await waitFor(async () => {
      expect(await menuEntries(user)).toContain("Projekt archivieren");
    });
    expect(await within(nav).findByRole("link", { name: "Kunden-Onboarding" })).toBeInTheDocument();
  });

  it("shows the notice without the way back to those who do not own the project", async () => {
    archiveApi({ owner: max, role: "READ", archivedAt: ARCHIVED_AT });
    renderApp(`/projects/${base.id}`);
    expect(await screen.findByText(BANNER)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Wiederherstellen" })).not.toBeInTheDocument();
    // Copying is open to everybody who can read; archiving is not offered.
    expect(await menuEntries(userEvent.setup())).toEqual([
      "Übersicht",
      "Notizen",
      "Einstellungen",
      "Archiv",
      "Drucken",
      "Als CSV exportieren",
      "Als JSON exportieren",
      "Kopieren …",
      "Als Vorlage speichern",
    ]);
  });

  it("does not offer archiving to an editor who is not the owner", async () => {
    archiveApi({ owner: max, role: "EDIT" });
    renderApp(`/projects/${base.id}`);
    expect(await menuEntries(userEvent.setup())).toEqual([
      "Neue Spalte",
      "Als Favorit anheften",
      "Übersicht",
      "Notizen",
      "Einstellungen",
      "Archiv",
      "Papierkorb",
      "Drucken",
      "Als CSV exportieren",
      "Als JSON exportieren",
      "Kopieren …",
      "Als Vorlage speichern",
    ]);
  });
});

describe("the archive of projects (C5)", () => {
  it("is reached from the sidebar and lists what was put aside", async () => {
    const user = userEvent.setup();
    const { calls } = archiveApi({ archivedAt: ARCHIVED_AT, role: "READ" });
    renderApp("/my-day");
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    // The heading "Projekte und Listen" leads to the page of all projects; the archived ones
    // are reached from there (V22). The plus creates things and holds no such entry.
    await user.click(within(nav).getByRole("link", { name: "Projekte und Listen" }));
    await user.click(
      await within(screen.getByRole("main")).findByRole("link", { name: "Archivierte Projekte" }),
    );

    expect(
      await screen.findByRole("heading", { name: "Archivierte Projekte und Listen" }),
    ).toBeInTheDocument();
    const entry = await screen.findByRole("link", { name: "Kunden-Onboarding" });
    expect(entry).toHaveAttribute("href", `/projects/${base.id}`);
    expect(
      screen.getByText(/Projekt · Besitzer: Anna Kern · Archiviert am 20\.11\.2026/),
    ).toBeInTheDocument();

    // The owner brings it back; the archive is empty then and the message has the focus.
    await user.click(screen.getByRole("button", { name: "Wiederherstellen: Kunden-Onboarding" }));
    expect(calls).toContainEqual({ method: "POST", path: `/projects/${base.id}/restore` });
    const message = await screen.findByText("„Kunden-Onboarding“ ist wiederhergestellt.");
    expect(
      await screen.findByRole("heading", { name: "Im Archiv liegt nichts" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Alle Projekte und Listen" })).toHaveAttribute(
      "href",
      "/projects",
    );
    await waitFor(() => {
      expect(message).toHaveFocus();
    });
    expect(await within(nav).findByRole("link", { name: "Kunden-Onboarding" })).toBeInTheDocument();
  });

  it("has no restore button on projects of others", async () => {
    archiveApi({ owner: max, role: "READ", archivedAt: ARCHIVED_AT });
    renderApp("/projects/archived");
    expect(await screen.findByRole("link", { name: "Kunden-Onboarding" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Wiederherstellen/ })).not.toBeInTheDocument();
  });
});

describe("copying a project (C5)", () => {
  it("suggests a name, asks what to take along and opens the copy", async () => {
    const user = userEvent.setup();
    const { calls } = archiveApi();
    const { router } = renderApp(`/projects/${base.id}`);
    await openCopy(user);

    const dialog = await screen.findByRole("dialog", { name: "Kopie anlegen" });
    const name = within(dialog).getByRole("textbox", { name: "Name der Kopie" });
    expect(name).toHaveValue("Kopie von Kunden-Onboarding");
    expect(name).toHaveFocus();
    const dueDates = within(dialog).getByRole("checkbox", {
      name: "Fälligkeiten und Wiederholungen übernehmen",
    });
    const people = within(dialog).getByRole("checkbox", {
      name: "Freigaben und Zuständige übernehmen",
    });
    expect(dueDates).not.toBeChecked();
    expect(people).not.toBeChecked();
    // The buttons of a dialog (V2): "Abbrechen" on the left, the main button on the right.
    const buttons = within(dialog)
      .getAllByRole("button")
      .map((button) => button.textContent.trim())
      .filter(Boolean);
    expect(buttons.slice(-2)).toEqual(["Abbrechen", "Kopie anlegen"]);

    // The suggested name is selected: typing replaces it.
    await user.keyboard("Onboarding Vorlage");
    await user.click(dueDates);
    await user.click(within(dialog).getByRole("button", { name: "Kopie anlegen" }));
    expect(calls).toContainEqual({
      method: "POST",
      path: `/projects/${base.id}/copy`,
      body: { name: "Onboarding Vorlage", dueDates: true, people: false },
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${ID(9)}`);
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes with Escape and gives the focus back; an empty name is not sent", async () => {
    const user = userEvent.setup();
    const { calls } = archiveApi();
    renderApp(`/projects/${base.id}`);
    await openCopy(user);
    const dialog = await screen.findByRole("dialog", { name: "Kopie anlegen" });
    await user.clear(within(dialog).getByRole("textbox", { name: "Name der Kopie" }));
    expect(within(dialog).getByRole("button", { name: "Kopie anlegen" })).toBeDisabled();
    await user.keyboard("{Enter}");
    expect(calls.some((call) => call.path.endsWith("/copy"))).toBe(false);

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    // The focus is back on the button of the menu the dialog was opened from.
    expect(screen.getByRole("button", { name: "Menü des Projekts" })).toHaveFocus();
    // The next opening starts fresh.
    await openCopy(user);
    expect(await screen.findByRole("textbox", { name: "Name der Kopie" })).toHaveValue(
      "Kopie von Kunden-Onboarding",
    );
  });

  it("says why a copy was refused and stays open", async () => {
    const user = userEvent.setup();
    archiveApi({}, { status: 400, body: { statusCode: 400, code: "PROJECT_TOO_LARGE" } });
    const { router } = renderApp(`/projects/${base.id}`);
    await openCopy(user);
    const dialog = await screen.findByRole("dialog", { name: "Kopie anlegen" });
    await user.click(within(dialog).getByRole("button", { name: "Kopie anlegen" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Dieses Projekt hat zu viele Aufgaben, um es in einem Schritt zu kopieren.",
    );
    expect(router.state.location.pathname).toBe(`/projects/${base.id}`);
  });
});

describe("findings of the review of phase 5", () => {
  it("asks for the counters of the sidebar again after a copy: it can bring due tasks", async () => {
    const user = userEvent.setup();
    const { calls } = archiveApi();
    const { router } = renderApp(`/projects/${base.id}`);
    await openCopy(user);
    const dialog = await screen.findByRole("dialog", { name: "Kopie anlegen" });
    const before = calls.filter((call) => call.path === "/views/counts").length;
    await user.click(within(dialog).getByRole("button", { name: "Kopie anlegen" }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/projects/${ID(9)}`);
    });
    await waitFor(() => {
      expect(calls.filter((call) => call.path === "/views/counts").length).toBeGreaterThan(before);
    });
  });

  it("suggests the name the project has now, also when it changed while the page was open", async () => {
    const user = userEvent.setup();
    let name = base.name;
    mockApi({
      handler: (call) => {
        const current = { ...base, name };
        if (call.method === "GET" && call.path === "/projects") return { body: [current] };
        if (call.method === "GET" && call.path === `/projects/${base.id}`) return { body: current };
        if (call.method === "GET" && call.path.endsWith("/board")) return { body: empty };
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
        return undefined;
      },
    });
    renderApp(`/projects/${base.id}`);
    await screen.findByRole("heading", { level: 1, name: "Kunden-Onboarding" });
    // Somebody renames the project elsewhere; coming back to the window brings the new name.
    name = "Onboarding 2027";
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await screen.findByRole("heading", { level: 1, name: "Onboarding 2027" });
    await openCopy(user);
    expect(await screen.findByRole("textbox", { name: "Name der Kopie" })).toHaveValue(
      "Kopie von Onboarding 2027",
    );
  });

  it("does not offer the folder of an archived project: the menu does not show it anyway", async () => {
    archiveApi({ archivedAt: ARCHIVED_AT, role: "READ" });
    renderApp(`/projects/${base.id}/settings`);
    expect(await screen.findByText(BANNER)).toBeInTheDocument();
    // The settings show the details, not the folder.
    expect(screen.getByRole("region", { name: "Angaben" })).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Ordner dieses Eintrags" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Ordner" })).not.toBeInTheDocument();
  });

  it("says next to the button when restoring was refused", async () => {
    const user = userEvent.setup();
    mockApi({
      handler: (call) => {
        const archived = { ...base, archivedAt: ARCHIVED_AT, role: "READ" as const };
        if (call.method === "GET" && call.path === "/projects") return { body: [] };
        if (call.method === "GET" && call.path === `/projects/${base.id}`)
          return { body: archived };
        if (call.method === "GET" && call.path.endsWith("/board")) return { body: empty };
        if (call.method === "POST" && call.path.endsWith("/restore")) {
          return { status: 403, body: { statusCode: 403, code: "FORBIDDEN" } };
        }
        if (["/directory/users", "/teams", "/customers?status=ACTIVE"].includes(call.path)) {
          return { body: [] };
        }
        return undefined;
      },
    });
    renderApp(`/projects/${base.id}`);
    const banner = await screen.findByText(BANNER);
    await user.click(screen.getByRole("button", { name: "Wiederherstellen" }));
    const notice = banner.closest("[tabindex]");
    expect(notice).not.toBeNull();
    await waitFor(() => {
      expect(within(notice as HTMLElement).getByRole("alert")).not.toBeEmptyDOMElement();
    });
    // Still archived, and the button is still there for another try.
    expect(screen.getByRole("button", { name: "Wiederherstellen" })).toBeInTheDocument();
  });
});
