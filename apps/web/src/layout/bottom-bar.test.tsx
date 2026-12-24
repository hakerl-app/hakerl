import type { FolderInfo, ProjectInfo } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi, TEST_INBOX, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";

// The bar at the lower edge of the phone and the page behind "Projekte" (H1). That the bar
// shows on phones only, stays at the edge and covers nothing is tested in the browser
// (e2e/tests/mobile.spec.ts); here: what it holds and what it marks.

const ID = (n: number) => `018f0000-0000-7000-8000-00000000000${String(n)}`;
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
const folder = (id: string, name: string, projectIds: string[]): FolderInfo => ({
  id,
  name,
  collapsed: true,
  projectIds,
});

function api(options: { projects?: ProjectInfo[]; folders?: FolderInfo[] } = {}) {
  return mockApi({
    handler: (call) => {
      if (call.method !== "GET") return undefined;
      if (call.path === "/projects") {
        return { body: options.projects ?? [shopping, onboarding, notes] };
      }
      if (call.path === "/folders") return { body: options.folders ?? [] };
      return undefined;
    },
  });
}

const bar = () => screen.findByRole("navigation", { name: "Schnellzugriff" });

describe("bar at the lower edge (H1)", () => {
  it("holds Mein Tag, Eingang, Projekte and Geplant, and marks the place one is at", async () => {
    api();
    renderApp("/my-day");
    const nav = await bar();
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Mein Tag", "Aufgaben", "Projekte", "Geplant"]);
    expect(within(nav).getByRole("link", { name: "Mein Tag" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    for (const name of ["Aufgaben", "Projekte", "Geplant"]) {
      expect(within(nav).getByRole("link", { name })).not.toHaveAttribute("aria-current");
    }
  });

  it.each([
    ["/projects", "Projekte"],
    [`/projects/${onboarding.id}`, "Projekte"],
    [`/projects/${onboarding.id}/settings`, "Projekte"],
    ["/projects/new", "Projekte"],
    ["/lists/new", "Projekte"],
    ["/folders", "Projekte"],
    ["/inbox", "Aufgaben"],
    ["/planned", "Geplant"],
  ])("on %s it marks %s", async (path, name) => {
    api();
    renderApp(path);
    const nav = await bar();
    const current = within(nav)
      .getAllByRole("link")
      .filter((link) => link.getAttribute("aria-current") === "page");
    expect(current.map((link) => link.textContent)).toEqual([name]);
  });

  it("marks Eingang, not Projekte, on the archive and the trash of the inbox", async () => {
    // Their addresses start like those of a project; the header says "Aufgaben".
    for (const page of ["archive", "trash"]) {
      mockApi({
        handler: (call) => {
          if (call.method !== "GET") return undefined;
          if (call.path === "/inbox" || call.path === `/projects/${TEST_INBOX.id}`) {
            return { body: { ...TEST_INBOX, shares: [] } };
          }
          if (call.path === "/projects" || call.path === "/folders") return { body: [] };
          if (call.path.startsWith(`/projects/${TEST_INBOX.id}/`)) return { body: [] };
          return undefined;
        },
      });
      const { unmount } = renderApp(`/projects/${TEST_INBOX.id}/${page}`);
      const nav = await bar();
      await waitFor(() => {
        const current = within(nav)
          .getAllByRole("link")
          .filter((link) => link.getAttribute("aria-current") === "page");
        expect(current.map((link) => link.textContent)).toEqual(["Aufgaben"]);
      });
      unmount();
    }
  });

  it("marks nothing on a page that is none of the four", async () => {
    api();
    renderApp("/important");
    const nav = await bar();
    for (const link of within(nav).getAllByRole("link")) {
      expect(link).not.toHaveAttribute("aria-current");
    }
  });

  it("leads to the page of all projects and lists", async () => {
    const user = userEvent.setup();
    api();
    const { router } = renderApp("/my-day");
    await user.click(within(await bar()).getByRole("link", { name: "Projekte" }));
    expect(router.state.location.pathname).toBe("/projects");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Projekte und Listen" }),
    ).toBeInTheDocument();
    expect(document.title).toBe("Projekte und Listen – Hakerl");
  });
});

describe("page of all projects and lists (H1)", () => {
  it("lists projects and lists with kind and visibility in words", async () => {
    api();
    renderApp("/projects");
    const main = await screen.findByRole("main");
    // Without folders: one list, named like the page.
    const list = await within(main).findByRole("list", { name: "Projekte und Listen" });
    const rows = within(list).getAllByRole("link");
    expect(rows.map((row) => row.textContent)).toEqual([
      "EinkaufListe · Privat",
      "Kunden-OnboardingProjekt · Team",
      "NotizenListe · Privat",
    ]);
    expect(rows[1]).toHaveAttribute("href", `/projects/${onboarding.id}`);
    expect(within(main).queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
  });

  it("shows the folders with what lies in them, also the closed and the empty ones", async () => {
    api({
      folders: [
        folder(ID(7), "Privat", [shopping.id]),
        folder(ID(8), "Arbeit", [onboarding.id]),
        folder(ID(9), "Später", []),
      ],
    });
    renderApp("/projects");
    const main = await screen.findByRole("main");
    // jsdom drops the blank between the hidden word and the name; a browser keeps it.
    const region = (name: string) =>
      within(main).findByRole("region", { name: new RegExp(`^${name.replace(" ", "\\s*")}$`) });
    const inFolder = async (name: string) => within(await region(name)).queryAllByRole("link");
    expect((await inFolder("Ordner Privat")).map((row) => row.textContent)).toEqual([
      "EinkaufListe · Privat",
    ]);
    expect((await inFolder("Ordner Arbeit")).map((row) => row.textContent)).toEqual([
      "Kunden-OnboardingProjekt · Team",
    ]);
    expect(await inFolder("Ordner Später")).toEqual([]);
    // Empty, it shows the way to fill it (V63).
    expect(
      within(await region("Ordner Später")).getByRole("button", {
        name: "Projekt oder Liste anlegen: Später",
      }),
    ).toBeInTheDocument();
    expect((await inFolder("Ohne Ordner")).map((row) => row.textContent)).toEqual([
      "NotizenListe · Privat",
    ]);
  });

  it("leads to a new project, a new list, the folders and the archive", async () => {
    api();
    renderApp("/projects");
    const main = await screen.findByRole("main");
    await within(main).findByRole("list", { name: "Projekte und Listen" });
    for (const [name, href] of [
      ["Neues Projekt", "/projects/new"],
      ["Neue Liste", "/lists/new"],
      ["Ordner verwalten", "/folders"],
      ["Archivierte Projekte", "/projects/archived"],
    ] as const) {
      expect(within(main).getByRole("link", { name })).toHaveAttribute("href", href);
    }
  });

  it("says so when there is nothing yet", async () => {
    api({ projects: [] });
    renderApp("/projects");
    const main = await screen.findByRole("main");
    expect(
      await within(main).findByText(/Noch keine Projekte oder Listen\. Lege oben/),
    ).toBeInTheDocument();
    expect(
      within(main).queryByRole("list", { name: "Projekte und Listen" }),
    ).not.toBeInTheDocument();
  });

  it("does not call a folder empty while the projects are missing", async () => {
    // The folders are there, the projects could not be loaded: nothing is known about what
    // lies in the folders.
    mockApi({
      handler: (call) => {
        if (call.path === "/folders") return { body: [folder(ID(7), "Privat", [shopping.id])] };
        if (call.path === "/projects") {
          return { status: 500, body: { statusCode: 500, code: "INTERNAL", message: "boom" } };
        }
        return undefined;
      },
    });
    renderApp("/projects");
    const main = await screen.findByRole("main");
    await waitFor(() => {
      expect(within(main).getByRole("alert")).not.toBeEmptyDOMElement();
    });
    expect(within(main).queryByText("Leer")).not.toBeInTheDocument();
    expect(within(main).queryByRole("heading", { level: 2 })).not.toBeInTheDocument();
  });

  it("shows the error when the projects cannot be loaded", async () => {
    mockApi({
      handler: (call) =>
        call.path === "/projects"
          ? { status: 500, body: { statusCode: 500, code: "INTERNAL", message: "boom" } }
          : undefined,
    });
    renderApp("/projects");
    const main = await screen.findByRole("main");
    expect(await within(main).findByRole("alert")).toBeInTheDocument();
  });
});
