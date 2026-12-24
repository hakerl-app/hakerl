import { hasProjectRole, PROJECT_LEVELS_MAX, type ProjectInfo } from "@hakerl/shared";

// Subprojects (C9) in the interface: the tree of the projects a user sees, and where a project
// may be put. The server decides; this only shows what it will allow.

/** A project with the subprojects shown under it. */
export interface ProjectNode {
  readonly project: ProjectInfo;
  readonly children: readonly ProjectNode[];
}

/**
 * The projects as a tree, in the order given (by name). A project whose parent is not in the
 * list stands at the top. The projects in `filed` (in a folder of the user) are left out of
 * the tree: the folder holds them, with their own subprojects under them (the folder comes
 * first).
 */
export function projectTree(
  projects: readonly ProjectInfo[],
  filed: ReadonlySet<string> = new Set(),
): { roots: ProjectNode[]; nodeOf: (id: string) => ProjectNode | undefined } {
  const present = new Set(projects.map((project) => project.id));
  const byParent = new Map<string, ProjectInfo[]>();
  for (const project of projects) {
    const parent = project.parentId;
    if (!parent || !present.has(parent)) continue;
    const list = byParent.get(parent) ?? [];
    list.push(project);
    byParent.set(parent, list);
  }
  const build = (project: ProjectInfo, depth: number): ProjectNode => ({
    project,
    children:
      depth >= PROJECT_LEVELS_MAX
        ? []
        : (byParent.get(project.id) ?? [])
            .filter((child) => !filed.has(child.id))
            .map((child) => build(child, depth + 1)),
  });
  const nodes = new Map<string, ProjectNode>();
  const remember = (node: ProjectNode) => {
    nodes.set(node.project.id, node);
    for (const child of node.children) remember(child);
  };
  const roots = projects
    .filter((project) => !project.parentId || !present.has(project.parentId))
    .filter((project) => !filed.has(project.id))
    .map((project) => build(project, 1));
  for (const root of roots) remember(root);
  return {
    roots,
    nodeOf: (id) => {
      const known = nodes.get(id);
      if (known) return known;
      const project = projects.find((entry) => entry.id === id);
      return project ? build(project, 1) : undefined;
    },
  };
}

/** The levels from the top down to this project, the project included. */
function levelOf(projects: readonly ProjectInfo[], project: ProjectInfo): number {
  let level = 1;
  let parent = project.parentId;
  const seen = new Set([project.id]);
  while (parent && !seen.has(parent)) {
    seen.add(parent);
    level += 1;
    parent = projects.find((entry) => entry.id === parent)?.parentId ?? null;
  }
  return level;
}

/** The levels of a project and what lies under it, as far as the user sees. */
function heightOf(projects: readonly ProjectInfo[], id: string): number {
  const children = projects.filter((entry) => entry.parentId === id);
  return 1 + Math.max(0, ...children.map((child) => heightOf(projects, child.id)));
}

/** Whether `id` lies somewhere under `ancestor`. */
function isBelow(projects: readonly ProjectInfo[], id: string, ancestor: string): boolean {
  let parent = projects.find((entry) => entry.id === id)?.parentId ?? null;
  const seen = new Set<string>();
  while (parent && !seen.has(parent)) {
    if (parent === ancestor) return true;
    seen.add(parent);
    parent = projects.find((entry) => entry.id === parent)?.parentId ?? null;
  }
  return false;
}

/**
 * The projects this one may be put under: projects with a board that the user may change,
 * not archived, not itself and nothing under it, and with room for it and what lies under it.
 */
export function parentCandidates(
  projects: readonly ProjectInfo[],
  project: ProjectInfo,
): ProjectInfo[] {
  const height = heightOf(projects, project.id);
  return projects.filter(
    (candidate) =>
      candidate.id !== project.id &&
      candidate.kind === "PROJECT" &&
      candidate.archivedAt === null &&
      hasProjectRole(candidate.role, "EDIT") &&
      !isBelow(projects, candidate.id, project.id) &&
      levelOf(projects, candidate) + height <= PROJECT_LEVELS_MAX,
  );
}

/** The project a project lies under, as the user sees it, or undefined. */
export function parentOf(
  projects: readonly ProjectInfo[] | undefined,
  project: { parentId?: string | null },
): ProjectInfo | undefined {
  if (!project.parentId) return undefined;
  return projects?.find((entry) => entry.id === project.parentId);
}
