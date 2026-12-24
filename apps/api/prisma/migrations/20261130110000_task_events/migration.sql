-- CreateEnum
CREATE TYPE "task_event_kind" AS ENUM ('CREATED', 'CHANGED', 'PLACED', 'MOVED', 'DONE', 'REOPENED', 'ARCHIVED', 'UNARCHIVED', 'TRASHED', 'RESTORED', 'SUBTASK_ADDED', 'SUBTASK_CHANGED', 'SUBTASK_REMOVED', 'COMMENT_ADDED', 'COMMENT_REMOVED', 'ATTACHMENT_ADDED', 'ATTACHMENT_REMOVED', 'RELATION_ADDED', 'RELATION_REMOVED', 'MERGED', 'HANDED_OVER', 'NEXT_IN_SERIES');

-- CreateTable
CREATE TABLE "task_events" (
    "id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" "task_event_kind" NOT NULL,
    "field" TEXT,
    "before" JSONB,
    "after" JSONB,
    "batch_id" UUID,

    CONSTRAINT "task_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_events_task_id_updated_at_idx" ON "task_events"("task_id", "updated_at");

-- AddForeignKey
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_events" ADD CONSTRAINT "task_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

