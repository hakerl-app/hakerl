-- Buttons of a project (E4, docs/SPEC.md 4.20): one to five steps that run on one of its tasks
-- with one click. The API keeps the rules the database cannot see: at most ten per project,
-- steps of the fixed kinds.
-- CreateTable
CREATE TABLE "project_buttons" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "steps" JSONB NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_buttons_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "project_buttons_project_id_position_idx" ON "project_buttons"("project_id", "position");

-- AddForeignKey
ALTER TABLE "project_buttons" ADD CONSTRAINT "project_buttons_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
