import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, expect, it } from "vitest";

import { createTestApp, type TestApp } from "./app.js";
import { resetDatabase } from "./database.js";

// V66: tasks that were checked off before the update go below the open ones once, in lists and
// in columns that are not the done column. The migration only moves rows, so it can run again
// on the current schema.

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
  await resetDatabase(t.prisma);
});

afterAll(async () => {
  await t.close();
});

it("puts done tasks below the open ones and leaves the done column alone", async () => {
  const user = await t.createUser({ email: "anna@example.com", role: "MEMBER" });
  const project = await t.prisma.project.create({
    data: {
      name: "Umzug",
      visibility: "PRIVATE",
      ownerId: user.id,
      columns: {
        create: [
          { name: "Offen", position: 0 },
          { name: "Erledigt", position: 1, isDone: true },
        ],
      },
    },
    include: { columns: { orderBy: { position: "asc" } } },
  });
  const [open, finished] = project.columns.map((column) => column.id);
  const add = (title: string, columnId: string | undefined, position: number, done: boolean) =>
    t.prisma.task.create({
      data: { title, position, done, projectId: project.id, columnId: columnId ?? "" },
    });
  await add("A", open, 0, true);
  await add("B", open, 1, false);
  await add("C", open, 2, true);
  await add("D", open, 5, false);
  await add("X", finished, 0, true);
  await add("Y", finished, 1, true);
  const file = new URL(
    "../prisma/migrations/20261223030000_done_below_open/migration.sql",
    import.meta.url,
  );
  for (const statement of (await readFile(fileURLToPath(file), "utf8")).split(/;\s*\n/)) {
    if (statement.trim()) await t.prisma.$executeRawUnsafe(statement);
  }
  const titles = async (columnId: string | undefined) =>
    (
      await t.prisma.task.findMany({
        where: { columnId: columnId ?? "" },
        orderBy: { position: "asc" },
      })
    ).map((task) => `${task.title}${String(task.position)}`);
  expect(await titles(open)).toEqual(["B1", "D5", "A6", "C7"]);
  expect(await titles(finished)).toEqual(["X0", "Y1"]);
});
