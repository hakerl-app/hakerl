-- A3: the day the work on a task begins. Never after the day of its due date; the API checks
-- that, because a task without a due date may have a start.
ALTER TABLE "tasks" ADD COLUMN "start_date" DATE;
