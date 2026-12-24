-- C14: a milestone is a task that marks an important date; it is a point in time, so it has
-- no start (A3).
ALTER TABLE "tasks" ADD COLUMN "milestone" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_milestone_no_start" CHECK (NOT "milestone" OR "start_date" IS NULL);
