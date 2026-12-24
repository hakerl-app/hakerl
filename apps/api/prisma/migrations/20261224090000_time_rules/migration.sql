-- Rules by time (E6): who saved a rule last (it acts as that person), the last day it was
-- looked at, and the occasions it has already run for at a task.
ALTER TABLE "project_rules" ADD COLUMN "saved_by_id" UUID,
ADD COLUMN "time_checked_on" DATE;

CREATE TABLE "rule_occasions" (
    "rule_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "occasion" VARCHAR(60) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rule_occasions_pkey" PRIMARY KEY ("rule_id","task_id","occasion")
);

CREATE INDEX "project_rules_saved_by_id_idx" ON "project_rules"("saved_by_id");
CREATE INDEX "rule_occasions_task_id_idx" ON "rule_occasions"("task_id");

ALTER TABLE "project_rules" ADD CONSTRAINT "project_rules_saved_by_id_fkey" FOREIGN KEY ("saved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "rule_occasions" ADD CONSTRAINT "rule_occasions_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "project_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "rule_occasions" ADD CONSTRAINT "rule_occasions_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
