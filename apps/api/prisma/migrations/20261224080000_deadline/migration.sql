-- The hard deadline of a task (A20): "muss fertig sein bis", a day of its own next to the due
-- date, and the notification on the day before.
ALTER TABLE "tasks" ADD COLUMN "deadline" DATE;
CREATE INDEX "tasks_deadline_idx" ON "tasks"("deadline");
ALTER TYPE "NotificationType" ADD VALUE 'DEADLINE' AFTER 'OVERDUE';
