-- CreateEnum
CREATE TYPE "audit_event_kind" AS ENUM ('LOGIN_SUCCEEDED', 'LOGIN_FAILED', 'ACCOUNT_LOCKED', 'RECOVERY_CODE_USED', 'LOGOUT', 'SESSION_REVOKED', 'PASSWORD_CHANGED', 'TWO_FACTOR_ENABLED', 'TWO_FACTOR_DISABLED', 'RECOVERY_CODES_RENEWED', 'PASSWORD_RESET', 'TWO_FACTOR_RESET', 'TWO_FACTOR_POLICY', 'USER_CREATED', 'USER_CHANGED', 'USER_BLOCKED', 'USER_UNBLOCKED', 'TEAM_CREATED', 'TEAM_CHANGED', 'TEAM_DELETED', 'PROJECT_SHARES', 'PROJECT_VISIBILITY', 'PROJECT_OWNER', 'PROJECT_ARCHIVED', 'PROJECT_UNARCHIVED', 'PROJECT_TRASHED', 'PROJECT_RESTORED', 'PROJECT_PURGED', 'PROJECT_AI', 'TEAMS_CHANNEL', 'TASK_PURGED', 'LABEL_DELETED', 'AI_SETTINGS', 'AI_KEY_SET', 'AI_KEY_REMOVED', 'SYSTEM_SETTINGS', 'EXPORT_DOWNLOADED', 'API_TOKEN_CREATED', 'API_TOKEN_REVOKED', 'API_TOKEN_REFUSED', 'CALENDAR_FEED_CREATED', 'CALENDAR_FEED_DELETED', 'WEBHOOK_SETTINGS', 'WEBHOOK_CREATED', 'WEBHOOK_CHANGED', 'WEBHOOK_DELETED', 'WEBHOOK_DISABLED', 'IMPORTED', 'DATA_EXPORTED', 'USER_DELETED');

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" "audit_event_kind" NOT NULL,
    "actor_id" UUID,
    "target_user_id" UUID,
    "project_id" UUID,
    "ip" VARCHAR(64),
    "user_agent" VARCHAR(300),
    "details" JSONB,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_events_created_at_idx" ON "audit_events"("created_at");

-- CreateIndex
CREATE INDEX "audit_events_target_user_id_created_at_idx" ON "audit_events"("target_user_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_events_actor_id_created_at_idx" ON "audit_events"("actor_id", "created_at");

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

