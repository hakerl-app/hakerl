-- The cover picture of a card (C15, docs/PHASE-14-PLAN.md step 8): one attachment of a task,
-- a picture, with a small copy that the board loads.
ALTER TABLE "attachments" ADD COLUMN     "cover_key" TEXT,
ADD COLUMN     "cover_type" TEXT,
ADD COLUMN     "is_cover" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "attachments_cover_key_key" ON "attachments"("cover_key");

-- At most one cover per task.
CREATE UNIQUE INDEX "attachments_one_cover_per_task" ON "attachments"("task_id") WHERE "is_cover";

-- A cover is a file with a small copy of a known type; only a cover has a small copy.
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_cover_complete" CHECK (
  ("is_cover" AND "kind" = 'FILE' AND "cover_key" IS NOT NULL
    AND "cover_type" IN ('image/webp', 'image/jpeg', 'image/png'))
  OR (NOT "is_cover" AND "cover_key" IS NULL AND "cover_type" IS NULL)
);
