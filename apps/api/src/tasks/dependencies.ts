import type { Dependency } from "@hakerl/shared";

import type { PrismaService } from "../database/prisma.service.js";

/** Predecessors among these tasks (A14), for the board and its timeline (C12). */
export async function dependenciesAmong(
  prisma: PrismaService,
  taskIds: readonly string[],
): Promise<Dependency[]> {
  if (taskIds.length === 0) return [];
  const rows = await prisma.taskRelation.findMany({
    where: { type: "BLOCKS", fromTaskId: { in: [...taskIds] }, toTaskId: { in: [...taskIds] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { fromTaskId: true, toTaskId: true },
  });
  return rows.map((row) => ({ fromId: row.fromTaskId, toId: row.toTaskId }));
}
