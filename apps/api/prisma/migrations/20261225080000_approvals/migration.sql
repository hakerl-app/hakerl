-- Approvals (D13): one person asks another for a clear yes or no about a task.
CREATE TYPE "approval_state" AS ENUM ('PENDING', 'GRANTED', 'REFUSED', 'WITHDRAWN');

CREATE TABLE "approvals" (
    "id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "asked_by_id" UUID,
    "decider_id" UUID,
    "state" "approval_state" NOT NULL DEFAULT 'PENDING',
    "question" TEXT NOT NULL DEFAULT '',
    "remark" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),
    CONSTRAINT "approvals_pkey" PRIMARY KEY ("id"),
    -- An open one has no end, a closed one has.
    CONSTRAINT "approvals_closed_at" CHECK (("state" = 'PENDING') = ("closed_at" IS NULL)),
    CONSTRAINT "approvals_refused_has_reason" CHECK ("state" <> 'REFUSED' OR "remark" <> '')
);

CREATE INDEX "approvals_task_id_created_at_idx" ON "approvals"("task_id", "created_at");
CREATE INDEX "approvals_decider_id_state_idx" ON "approvals"("decider_id", "state");
-- At most one open request per task.
CREATE UNIQUE INDEX "approvals_one_open_per_task" ON "approvals"("task_id") WHERE "state" = 'PENDING';

ALTER TABLE "approvals" ADD CONSTRAINT "approvals_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_asked_by_id_fkey" FOREIGN KEY ("asked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_decider_id_fkey" FOREIGN KEY ("decider_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TYPE "NotificationType" ADD VALUE 'APPROVAL_ASKED';
ALTER TYPE "NotificationType" ADD VALUE 'APPROVAL_GRANTED';
ALTER TYPE "NotificationType" ADD VALUE 'APPROVAL_REFUSED';

ALTER TYPE "task_event_kind" ADD VALUE 'APPROVAL_ASKED';
ALTER TYPE "task_event_kind" ADD VALUE 'APPROVAL_GRANTED';
ALTER TYPE "task_event_kind" ADD VALUE 'APPROVAL_REFUSED';
ALTER TYPE "task_event_kind" ADD VALUE 'APPROVAL_WITHDRAWN';
