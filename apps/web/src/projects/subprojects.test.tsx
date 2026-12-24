import type { BoardInfo, ProjectDetails, ProjectInfo } from "@hakerl/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi, TEST_USER } from "@/test/api-mock";
import { renderApp } from "@/test/render";
import { choose, offered } from "@/test/select";

// Subprojects (C9) in the interface: under their project in the sidebar and on the page
// "Projekte und Listen", the parent below the title, and the choice in the settings.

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
  parentId: null,
  ...extra,
});
const huber = project(1, "Kunde Huber");
const website = project(2, "Website", { parentId: huber.id });
const shop = project(3, "Shop");
const board: BoardInfo = { columns: [], tasks: [] };

function treeApi(projects: ProjectInfo[] = [huber, website, shop]) {
  let current = projects;
  return mockApi({
    handler: (call) => {
      if (call.method === "GET") {
        if (call.path === "/projects") return { body: current };
        const found = current.find((entry) => call.path === `/projects/${entry.id}`);
        if (found) return { body: { ...found, shares: [] } satisfies ProjectDetails };
        if (call.path.endsWith("/board")) return { body: board };
        if (call.path === "/folders") return { body: [] };
        return undefined;
      }
      if (call.method === "PATCH" && call.path.startsWith("/projects/")) {
        const id = call.path.slice("/projects/".length);
        const { parentId } = call.body as { parentId: string | null };
        current = current.map((entry) => (entry.id === id ? { ...entry, parentId } : entry));
        return { body: current.find((entry) => entry.id === id) };
      }
      return undefined;
    },
  });
}

describe("subprojects (C9)", () => {
  it("stand under their project in the sidebar, and the page names the parent below the title", async () => {
    treeApi();
    renderApp(`/projects/${website.id}`);
    const nav = await screen.findByRole("navigation", { name: "Hauptmenü" });
    const under = await within(nav).findByRole("list", { name: "Unterprojekte von Kunde Huber" });
    expect(within(under).getByRole("link", { name: /Website/ })).toBeInTheDocument();
    expect(within(under).queryByRole("link", { name: /Shop/ })).not.toBeInTheDocument();
    expect(await screen.findByText("in Kunde Huber")).toBeInTheDocument();
  });

  it("are indented on the page „Projekte und Listen“ and say where they lie", async () => {
    treeApi();
    renderApp("/projects");
    const list = await screen.findByRole("list", { name: "Projekte und Listen" });
    expect(
      within(list)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      expect.stringContaining("Kunde Huber"),
      expect.stringContaining("in Kunde Huber"),
      expect.stringContaining("Shop"),
    ]);
  });

  it("are placed by the owner in the settings, among the projects with room", async () => {
    const user = userEvent.setup();
    const { calls } = treeApi();
    renderApp(`/projects/${shop.id}/settings`);
    const field = await screen.findByRole("combobox", { name: "Übergeordnetes Projekt" });
    // Website lies on the second level: Shop would fit under it, Huber has room too.
    expect(await offered(user, field)).toEqual(["Keines (ganz oben)", "Kunde Huber", "Website"]);
    await user.keyboard("{Escape}");
    await choose(user, field, "Kunde Huber");
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PATCH",
        path: `/projects/${shop.id}`,
        body: { parentId: huber.id },
      });
    });
  });

  it("go back to the top with „Keines“ even when the owner sees no parent", async () => {
    // For its owner Shop stands at the top: its parent may be one the owner no longer sees.
    const user = userEvent.setup();
    const { calls } = treeApi();
    renderApp(`/projects/${shop.id}/settings`);
    const field = await screen.findByRole("combobox", { name: "Übergeordnetes Projekt" });
    expect(field).toHaveTextContent("Keines (ganz oben)");
    await choose(user, field, "Keines (ganz oben)");
    await waitFor(() => {
      expect(calls).toContainEqual({
        method: "PATCH",
        path: `/projects/${shop.id}`,
        body: { parentId: null },
      });
    });
  });

  it("offer the choice to the owner only", async () => {
    treeApi([huber, { ...shop, role: "EDIT" }]);
    renderApp(`/projects/${shop.id}/settings`);
    await screen.findByRole("combobox", { name: "Kunde" });
    expect(
      screen.queryByRole("combobox", { name: "Übergeordnetes Projekt" }),
    ).not.toBeInTheDocument();
  });
});
