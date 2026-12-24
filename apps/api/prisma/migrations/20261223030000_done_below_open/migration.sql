-- V66 (docs/SPEC.md 4.4): outside the done column, what is done stands below what is open. From
-- now on checking off does that; here once for the tasks that were checked off before. The done
-- ones keep their order among each other, the open ones their numbers.
UPDATE "tasks" AS t
SET "position" = bottom."position" + sunk."place"
FROM (
  SELECT "column_id", max("position") AS "position" FROM (
    SELECT "column_id", "position" FROM "tasks"
    UNION ALL SELECT "column_id", "position" FROM "task_placements"
  ) AS cards GROUP BY "column_id"
) AS bottom, (
  SELECT s."id", s."column_id",
    (row_number() OVER (PARTITION BY s."column_id" ORDER BY s."position", s."id"))::int AS "place"
  FROM "tasks" s JOIN "columns" c ON c."id" = s."column_id"
  WHERE s."done" AND NOT c."is_done"
) AS sunk
WHERE t."id" = sunk."id" AND bottom."column_id" = sunk."column_id";

UPDATE "task_placements" AS p
SET "position" = bottom."position" + sunk."place"
FROM (
  SELECT "column_id", max("position") AS "position" FROM (
    SELECT "column_id", "position" FROM "tasks"
    UNION ALL SELECT "column_id", "position" FROM "task_placements"
  ) AS cards GROUP BY "column_id"
) AS bottom, (
  SELECT s."task_id", s."project_id", s."column_id",
    (row_number() OVER (PARTITION BY s."column_id" ORDER BY s."position", s."task_id"))::int
      AS "place"
  FROM "task_placements" s
  JOIN "columns" c ON c."id" = s."column_id"
  JOIN "tasks" t ON t."id" = s."task_id"
  WHERE t."done" AND NOT c."is_done"
) AS sunk
WHERE p."task_id" = sunk."task_id" AND p."project_id" = sunk."project_id"
  AND bottom."column_id" = sunk."column_id";
