-- Runs of rules (E3, docs/SPEC.md 4.20): written with the change that sets a rule off, carried
-- out a moment later by the job "rule-runs". The unique key lets a rule run at most once per
-- chain and task.
-- CreateTable
CREATE TABLE "rule_runs" (
    "id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "actor_id" UUID,
    "chain" UUID NOT NULL,
    "depth" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "done_at" TIMESTAMPTZ(3),
    "ran" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "rule_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "rule_runs_chain_rule_id_task_id_key" ON "rule_runs"("chain", "rule_id", "task_id");

-- CreateIndex
CREATE INDEX "rule_runs_done_at_created_at_idx" ON "rule_runs"("done_at", "created_at");

-- CreateIndex
CREATE INDEX "rule_runs_task_id_done_at_idx" ON "rule_runs"("task_id", "done_at");

-- CreateIndex
CREATE INDEX "rule_runs_rule_id_idx" ON "rule_runs"("rule_id");

-- CreateIndex
CREATE INDEX "rule_runs_actor_id_idx" ON "rule_runs"("actor_id");

-- AddForeignKey
ALTER TABLE "rule_runs" ADD CONSTRAINT "rule_runs_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "project_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule_runs" ADD CONSTRAINT "rule_runs_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rule_runs" ADD CONSTRAINT "rule_runs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
