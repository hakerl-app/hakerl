-- Time of a task (A16, docs/PHASE-15-PLAN.md step 4): an estimate in minutes, and entries of
-- time spent, one per person and day each.
ALTER TABLE "tasks" ADD COLUMN     "estimate_minutes" INTEGER,
ADD COLUMN     "logged_minutes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_estimate_range"
  CHECK ("estimate_minutes" IS NULL OR "estimate_minutes" BETWEEN 1 AND 59940);
-- The sum of the entries below, kept along with them, so that boards need not add them up.
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_logged_not_negative" CHECK ("logged_minutes" >= 0);

CREATE TABLE "time_entries" (
    "id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "user_id" UUID,
    "day" DATE NOT NULL,
    "minutes" SMALLINT NOT NULL,
    "note" VARCHAR(200),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "time_entries_pkey" PRIMARY KEY ("id"),
    -- One entry is at most one day long.
    CONSTRAINT "time_entries_minutes_range" CHECK ("minutes" BETWEEN 1 AND 1440)
);

CREATE INDEX "time_entries_task_id_day_idx" ON "time_entries"("task_id", "day");

CREATE INDEX "time_entries_user_id_idx" ON "time_entries"("user_id");

ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
