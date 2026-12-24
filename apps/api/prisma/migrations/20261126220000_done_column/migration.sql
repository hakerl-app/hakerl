-- AlterTable
ALTER TABLE "columns" ADD COLUMN     "is_done" BOOLEAN NOT NULL DEFAULT false;


-- At most one done column per project (C11, docs/SPEC.md 4.4).
CREATE UNIQUE INDEX "columns_one_done_per_project" ON "columns"("project_id") WHERE "is_done";

-- Boards that exist already: the column named "Erledigt" becomes the done column, when the
-- project has exactly one of that name. The tasks in it do not change.
UPDATE "columns" AS c
SET "is_done" = true
FROM "projects" AS p
WHERE p."id" = c."project_id"
  AND p."kind" = 'PROJECT'
  AND c."name" = 'Erledigt'
  AND (
    SELECT count(*) FROM "columns" AS same
    WHERE same."project_id" = c."project_id" AND same."name" = 'Erledigt'
  ) = 1;
