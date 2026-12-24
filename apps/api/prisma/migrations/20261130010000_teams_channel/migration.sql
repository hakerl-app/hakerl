-- Phase 9, step 10: the Teams channel of a project (D10): its sealed address and the reports.

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "teams_webhook_hint" VARCHAR(4),
ADD COLUMN     "teams_webhook_sealed" TEXT,
ADD COLUMN     "teams_webhook_set_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "teams_messages" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "actor_id" UUID,
    "dedupe_key" TEXT,
    "state" "delivery_state" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),
    "last_error" VARCHAR(200),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teams_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "teams_messages_dedupe_key_key" ON "teams_messages"("dedupe_key");

-- CreateIndex
CREATE INDEX "teams_messages_state_next_attempt_at_idx" ON "teams_messages"("state", "next_attempt_at");

-- CreateIndex
CREATE INDEX "teams_messages_project_id_idx" ON "teams_messages"("project_id");

-- AddForeignKey
ALTER TABLE "teams_messages" ADD CONSTRAINT "teams_messages_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teams_messages" ADD CONSTRAINT "teams_messages_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teams_messages" ADD CONSTRAINT "teams_messages_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

