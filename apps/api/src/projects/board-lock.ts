import type { Prisma } from "../generated/prisma/client.js";

/**
 * Makes changes to the boards of the given projects wait for each other (spec 4.4):
 * the order of columns and cards is the same for everybody, so two requests must not work
 * out places from the same old state.
 *
 * It is a row lock on each project, taken in a fixed order, so that two requests that need
 * the same two projects never wait for one another. The lock is "no key update": whatever
 * only refers to the project (a new comment, a new task of another kind of request) does not
 * wait for it. Everything read before the lock has to be read again after it.
 */
export async function lockBoards(
  tx: Prisma.TransactionClient,
  projectIds: readonly string[],
): Promise<void> {
  for (const id of [...new Set(projectIds)].sort()) {
    await tx.$queryRaw`SELECT 1 FROM projects WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  }
}
