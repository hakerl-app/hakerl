-- CreateTable
CREATE TABLE "my_day_entries" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "task_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "my_day_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "my_day_entries_user_id_day_position_idx" ON "my_day_entries"("user_id", "day", "position");

-- CreateIndex
CREATE UNIQUE INDEX "my_day_entries_user_id_day_task_id_key" ON "my_day_entries"("user_id", "day", "task_id");

-- AddForeignKey
ALTER TABLE "my_day_entries" ADD CONSTRAINT "my_day_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "my_day_entries" ADD CONSTRAINT "my_day_entries_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

