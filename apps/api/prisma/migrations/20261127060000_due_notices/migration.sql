-- D3 (docs/SPEC.md 7): the daily check for tasks that are due today or overdue serves each
-- user once per calendar day; this column remembers the day.
-- AlterTable
ALTER TABLE "users" ADD COLUMN     "due_noticed_on" DATE;

