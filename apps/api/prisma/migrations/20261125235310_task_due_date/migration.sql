-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "due_at" TIMESTAMPTZ(3),
ADD COLUMN     "due_date" DATE;

-- CreateIndex
CREATE INDEX "tasks_due_date_idx" ON "tasks"("due_date");
