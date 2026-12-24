import type { ReportChoice } from "@hakerl/shared";

import type { PrismaService } from "../database/prisma.service.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { ProjectsService } from "../projects/projects.service.js";

/** What a task belongs to, as one user sees it. */
export interface TaskPlace {
  title: string;
  project: ReportChoice;
  customer: ReportChoice | null;
}

/**
 * The project and the customer of tasks for one reader (plan "Phase 20"): the
 * own project where the reader sees it, else the first further project (A17) they see. The
 * customer is the one of the task, else the one of that project. A task seen nowhere is left out.
 * @param active count the own project only while it is not archived, like the views do
 */
export async function taskPlaces(
  prisma: PrismaService,
  projects: ProjectsService,
  userId: string,
  where: Prisma.TaskWhereInput,
  { active }: { active: boolean },
): Promise<Map<string, TaskPlace>> {
  const [tasks, seen] = await Promise.all([
    prisma.task.findMany({
      where,
      select: {
        id: true,
        title: true,
        projectId: true,
        customer: { select: { id: true, name: true } },
        placements: { select: { projectId: true }, orderBy: { createdAt: "asc" } },
      },
    }),
    prisma.project.findMany({
      where: projects.accessibleWhere(userId),
      select: {
        id: true,
        name: true,
        archivedAt: true,
        customer: { select: { id: true, name: true } },
      },
    }),
  ]);
  const visible = new Map(seen.map((project) => [project.id, project]));
  const result = new Map<string, TaskPlace>();
  for (const task of tasks) {
    const home = visible.get(task.projectId);
    const project =
      home && !(active && home.archivedAt)
        ? home
        : task.placements
            .map((placement) => visible.get(placement.projectId))
            .find((entry) => entry?.archivedAt === null);
    if (!project) continue;
    result.set(task.id, {
      title: task.title,
      project: { id: project.id, name: project.name },
      customer: task.customer ?? project.customer,
    });
  }
  return result;
}
