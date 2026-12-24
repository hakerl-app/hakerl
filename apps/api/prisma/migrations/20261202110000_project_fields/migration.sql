-- Own fields of a project (A15, docs/PHASE-15-PLAN.md step 7): a text, a number, a choice or
-- a day, and the value of every task.
CREATE TYPE "FieldKind" AS ENUM ('TEXT', 'NUMBER', 'CHOICE', 'DATE');

CREATE TABLE "project_fields" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "kind" "FieldKind" NOT NULL,
    "position" INTEGER NOT NULL,
    "options" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_fields_pkey" PRIMARY KEY ("id"),
    -- The values of a choice are a list; the other kinds have none.
    CONSTRAINT "project_fields_options_list" CHECK (
      jsonb_typeof("options") = 'array'
      AND ("kind" = 'CHOICE' OR jsonb_array_length("options") = 0)
    )
);

CREATE TABLE "task_field_values" (
    "task_id" UUID NOT NULL,
    "field_id" UUID NOT NULL,
    "text" VARCHAR(500),
    "number" DECIMAL(14,4),
    "date" DATE,
    "option_id" UUID,

    CONSTRAINT "task_field_values_pkey" PRIMARY KEY ("task_id","field_id"),
    -- Exactly one value, of the column of the kind.
    CONSTRAINT "task_field_values_one_value" CHECK (
      num_nonnulls("text", "number", "date", "option_id") = 1
    )
);

CREATE INDEX "project_fields_project_id_position_idx" ON "project_fields"("project_id", "position");

-- One name once per project, whatever the case of its letters.
CREATE UNIQUE INDEX "project_fields_name_per_project" ON "project_fields"("project_id", lower("name"));

CREATE INDEX "task_field_values_field_id_idx" ON "task_field_values"("field_id");

ALTER TABLE "project_fields" ADD CONSTRAINT "project_fields_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "task_field_values" ADD CONSTRAINT "task_field_values_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "task_field_values" ADD CONSTRAINT "task_field_values_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "project_fields"("id") ON DELETE CASCADE ON UPDATE CASCADE;
