-- The archive holds done tasks only (A13). Two requests at the same moment (one archives, one
-- reopens) must not leave an open task in the archive, where nobody would see it.
-- Prisma cannot describe a check constraint, so it lives only in this migration.
UPDATE "tasks" SET "archived_at" = NULL WHERE "archived_at" IS NOT NULL AND NOT "done";
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_archived_only_done" CHECK ("archived_at" IS NULL OR "done");
