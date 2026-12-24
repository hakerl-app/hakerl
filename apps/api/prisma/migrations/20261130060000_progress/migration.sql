-- A18: progress in percent set by hand; null means it comes from the checklist.
ALTER TABLE "tasks" ADD COLUMN "progress" SMALLINT;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_progress_percent" CHECK ("progress" BETWEEN 0 AND 100);
