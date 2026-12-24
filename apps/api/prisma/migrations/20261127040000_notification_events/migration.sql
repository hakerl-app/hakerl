-- D3 (docs/SPEC.md 7): the kinds of events a user is told about, who caused an event, events
-- about a project, a key against doubles for the daily check of due dates, and the switch per
-- kind of event.
-- The new values are only added here, not used: PostgreSQL does not allow a new enum value to
-- be used in the transaction that adds it.
ALTER TYPE "NotificationType" ADD VALUE 'ASSIGNED';
ALTER TYPE "NotificationType" ADD VALUE 'MENTIONED';
ALTER TYPE "NotificationType" ADD VALUE 'COMMENT';
ALTER TYPE "NotificationType" ADD VALUE 'TASK_DONE';
ALTER TYPE "NotificationType" ADD VALUE 'TASK_REOPENED';
ALTER TYPE "NotificationType" ADD VALUE 'DUE_TODAY';
ALTER TYPE "NotificationType" ADD VALUE 'OVERDUE';
ALTER TYPE "NotificationType" ADD VALUE 'PROJECT_ADDED';

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "actor_id" UUID,
ADD COLUMN     "dedupe_key" TEXT,
ADD COLUMN     "project_id" UUID;

-- CreateTable
CREATE TABLE "notification_settings" (
    "user_id" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "in_app" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "notification_settings_pkey" PRIMARY KEY ("user_id","type")
);

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

