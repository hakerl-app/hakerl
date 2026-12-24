-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "next_task_id" UUID,
ADD COLUMN     "recurrence" JSONB,
ADD COLUMN     "series_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "tasks_next_task_id_key" ON "tasks"("next_task_id");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_next_task_id_fkey" FOREIGN KEY ("next_task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

