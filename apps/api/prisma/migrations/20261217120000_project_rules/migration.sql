-- Rules of a project (E3, docs/SPEC.md 4.20): "Wenn … dann …" with one trigger and one to three
-- actions. The API keeps what the database cannot see: at most 20 per project, fixed kinds.
-- CreateTable
CREATE TABLE "project_rules" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "trigger" JSONB NOT NULL,
    "actions" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL,
    "last_error" JSONB,
    "last_error_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "project_rules_project_id_position_idx" ON "project_rules"("project_id", "position");

-- AddForeignKey
ALTER TABLE "project_rules" ADD CONSTRAINT "project_rules_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
