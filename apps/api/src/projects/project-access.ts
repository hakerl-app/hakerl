import type { UserSummary } from "@hakerl/shared";

import type { Prisma } from "../generated/prisma/client.js";

/**
 * Filter for "projects this user can see": their own, those open to everybody, and those
 * shared with them in person or through a team. The one place where this rule is written
 * down; ProjectsService.accessibleWhere gives it to the features.
 */
export function projectAccessibleWhere(userId: string): Prisma.ProjectWhereInput {
  return {
    deletedAt: null,
    OR: [
      { ownerId: userId },
      { visibility: "TEAM" },
      { members: { some: { userId } } },
      { members: { some: { team: { members: { some: { userId } } } } } },
    ],
  };
}

/**
 * Filter for "tasks this user can see" (A17): through their own project (its home project),
 * or through a further project they stand in that the user can see and that is not archived.
 * The trash, the archive of tasks and archived home projects are the callers' concern.
 */
export function taskVisibleWhere(userId: string): Prisma.TaskWhereInput {
  return {
    OR: [
      { project: projectAccessibleWhere(userId) },
      {
        placements: {
          some: { project: { ...projectAccessibleWhere(userId), archivedAt: null } },
        },
      },
    ],
  };
}

/**
 * The active users who have a role in the project: the owner, people it is shared with,
 * members of teams it is shared with and, for visibility "Team", everybody. The same rule as
 * projectAccessibleWhere, seen from the project. Only they can be assigned to its tasks
 * (spec 4.1), and only they get its live events (D6).
 */
export async function peopleWithAccess(
  db: Prisma.TransactionClient,
  projectId: string,
): Promise<UserSummary[]> {
  const project = await db.project.findFirst({
    where: { id: projectId, deletedAt: null },
    select: { ownerId: true, visibility: true },
  });
  if (!project) return [];
  return db.user.findMany({
    where: {
      disabledAt: null,
      ...(project.visibility === "TEAM"
        ? {}
        : {
            OR: [
              { id: project.ownerId },
              { projectShares: { some: { projectId } } },
              { teams: { some: { team: { projectShares: { some: { projectId } } } } } },
            ],
          }),
    },
    select: { id: true, name: true, initials: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
}
