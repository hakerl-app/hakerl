-- C13: at most so many open cards in a column (docs/PHASE-14-PLAN.md step 4). Shown on the
-- board, never enforced. 1 to 99, and never on the done column, whichever way a column comes
-- about (board, copy, template, default and AI columns, import).
-- AlterTable
ALTER TABLE "columns" ADD COLUMN     "wip_limit" INTEGER;

ALTER TABLE "columns" ADD CONSTRAINT "columns_wip_limit_range"
  CHECK ("wip_limit" IS NULL OR "wip_limit" BETWEEN 1 AND 99);
ALTER TABLE "columns" ADD CONSTRAINT "columns_wip_limit_not_done"
  CHECK (NOT "is_done" OR "wip_limit" IS NULL);
