-- Changes made by a button, a rule or the form of a project (E3, E4, E5, docs/SPEC.md 4.20):
-- the entry of the history keeps which one, with its name at the time.
-- AlterTable
ALTER TABLE "task_events" ADD COLUMN     "via" JSONB;
