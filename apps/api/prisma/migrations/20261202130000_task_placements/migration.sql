-- A task in more projects than its own (A17, docs/SPEC.md 4.19): its column and place on the
-- board of each further project. The API keeps the rules the database cannot see: at most
-- five, never the home project, never an inbox.
-- CreateTable
CREATE TABLE "task_placements" (
    "task_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "column_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "added_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_placements_pkey" PRIMARY KEY ("task_id","project_id")
);

-- CreateIndex
CREATE INDEX "task_placements_project_id_column_id_position_idx" ON "task_placements"("project_id", "column_id", "position");

-- AddForeignKey
ALTER TABLE "task_placements" ADD CONSTRAINT "task_placements_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_placements" ADD CONSTRAINT "task_placements_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_placements" ADD CONSTRAINT "task_placements_column_id_project_id_fkey" FOREIGN KEY ("column_id", "project_id") REFERENCES "columns"("id", "project_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_placements" ADD CONSTRAINT "task_placements_added_by_id_fkey" FOREIGN KEY ("added_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

