import type { ProjectInfo } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import { parentCandidates, parentOf, projectTree } from "./project-tree";

// Subprojects (C9) in the interface: the tree of what a user sees, and where a project may go.

const owner = { id: "anna", name: "Anna Kern", initials: "AK" };
const project = (
  id: string,
  parentId: string | null = null,
  extra: Partial<ProjectInfo> = {},
): ProjectInfo => ({
  id,
  name: id,
  kind: "PROJECT",
  visibility: "PRIVATE",
  defaultRole: "EDIT",
  owner,
  customer: null,
  role: "OWNER",
  archivedAt: null,
  parentId,
  ...extra,
});

const names = (nodes: readonly { project: ProjectInfo; children: readonly unknown[] }[]) =>
  nodes.map((node) => node.project.name);

describe("the tree of projects (C9)", () => {
  const projects = [
    project("Huber"),
    project("Website", "Huber"),
    project("Texte", "Website"),
    project("Shop", "Huber"),
    // Its parent is not among the projects of the user: it stands at the top.
    project("Verwaist", "Unsichtbar"),
  ];

  it("puts subprojects under their project, and a project without its parent at the top", () => {
    const { roots } = projectTree(projects);
    expect(names(roots)).toEqual(["Huber", "Verwaist"]);
    const huber = roots[0];
    expect(names(huber?.children ?? [])).toEqual(["Website", "Shop"]);
    expect(names(huber?.children[0]?.children ?? [])).toEqual(["Texte"]);
  });

  it("leaves what lies in a folder to the folder, with its own subprojects under it", () => {
    const { roots, nodeOf } = projectTree(projects, new Set(["Website"]));
    expect(names(roots)).toEqual(["Huber", "Verwaist"]);
    expect(names(roots[0]?.children ?? [])).toEqual(["Shop"]);
    expect(names(nodeOf("Website")?.children ?? [])).toEqual(["Texte"]);
    expect(nodeOf("Unbekannt")).toBeUndefined();
  });

  it("names the parent a user sees", () => {
    expect(parentOf(projects, { parentId: "Huber" })?.name).toBe("Huber");
    expect(parentOf(projects, { parentId: "Unsichtbar" })).toBeUndefined();
    expect(parentOf(projects, {})).toBeUndefined();
  });
});

describe("where a project may go (C9)", () => {
  it("offers projects with a board the user may change, with room, never itself or its own", () => {
    const projects = [
      project("Huber"),
      project("Website", "Huber"),
      project("Texte", "Website"),
      project("Notizen", null, { kind: "LIST" }),
      project("Fremd", null, { role: "READ" }),
      project("Bearbeiten", null, { role: "EDIT" }),
      project("Shop"),
      project("Bilder", "Shop"),
    ];
    const of = (id: string): ProjectInfo => {
      const found = projects.find((entry) => entry.id === id);
      if (!found) throw new Error(`No project ${id}`);
      return found;
    };
    // "Texte" is on the third level: nothing goes under it. "Shop" has a child: it fits only
    // under a project at the top.
    expect(parentCandidates(projects, of("Shop")).map((entry) => entry.name)).toEqual([
      "Huber",
      "Bearbeiten",
    ]);
    // Huber holds three levels already: it fits under nothing.
    expect(parentCandidates(projects, of("Huber"))).toEqual([]);
    // Website, with "Texte" under it, never goes under "Texte", its own.
    expect(parentCandidates(projects, of("Website")).map((entry) => entry.name)).toEqual([
      "Huber",
      "Bearbeiten",
      "Shop",
    ]);
  });
});
