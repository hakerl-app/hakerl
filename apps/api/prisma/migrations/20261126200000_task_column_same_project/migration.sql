-- A task lies in a column of its own project. Until now two separate references allowed a
-- task of one project to point at a column of another one (a race between "move the card" and
-- "move the task to another project" could leave it there). First repair what may exist:
-- such a task goes to the first column of its project.
UPDATE "tasks" AS t
SET "column_id" = (
  SELECT c."id" FROM "columns" AS c
  WHERE c."project_id" = t."project_id"
  ORDER BY c."position", c."id"
  LIMIT 1
)
WHERE NOT EXISTS (
  SELECT 1 FROM "columns" AS c WHERE c."id" = t."column_id" AND c."project_id" = t."project_id"
);

-- DropForeignKey
ALTER TABLE "tasks" DROP CONSTRAINT "tasks_column_id_fkey";

-- CreateIndex
CREATE UNIQUE INDEX "columns_id_project_id_key" ON "columns"("id", "project_id");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_column_id_project_id_fkey" FOREIGN KEY ("column_id", "project_id") REFERENCES "columns"("id", "project_id") ON DELETE RESTRICT ON UPDATE CASCADE;

