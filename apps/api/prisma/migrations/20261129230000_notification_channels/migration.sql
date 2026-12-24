-- Phase 9, step 5: switches per channel, the e-mail mode and the way out for deliveries
-- (D4, D5, D10).

-- A new task in a project: told only to the Teams channel of the project (D10).
ALTER TYPE "NotificationType" ADD VALUE 'TASK_CREATED';

-- CreateEnum
CREATE TYPE "email_mode" AS ENUM ('INSTANT', 'DAILY');

-- CreateEnum
CREATE TYPE "delivery_channel" AS ENUM ('EMAIL', 'PUSH');

-- CreateEnum
CREATE TYPE "delivery_state" AS ENUM ('PENDING', 'DIGEST', 'SENT', 'SKIPPED', 'FAILED');

-- One switch per channel. Push starts as the user had set the app: who switched a kind off at
-- the bell will mostly not want it as a push message either. E-mail starts off for everybody.
ALTER TABLE "notification_settings" ADD COLUMN "email" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "push" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "teams" BOOLEAN NOT NULL DEFAULT true;
UPDATE "notification_settings" SET "push" = "in_app";

-- AlterTable
ALTER TABLE "users" ADD COLUMN "email_mode" "email_mode" NOT NULL DEFAULT 'INSTANT',
ADD COLUMN "digest_sent_on" DATE;

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN "show_in_app" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "id" UUID NOT NULL,
    "notification_id" UUID NOT NULL,
    "channel" "delivery_channel" NOT NULL,
    "state" "delivery_state" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),
    "last_error" VARCHAR(200),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notification_deliveries_state_next_attempt_at_idx" ON "notification_deliveries"("state", "next_attempt_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_deliveries_notification_id_channel_key" ON "notification_deliveries"("notification_id", "channel");

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
