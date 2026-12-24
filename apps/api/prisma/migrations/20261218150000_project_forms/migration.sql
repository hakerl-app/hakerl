-- The form of a project (E5, docs/SPEC.md 4.20) and the requests sent through it: at most one
-- form per project, reached at /forms/:token by anybody signed in. A request becomes a task;
-- the requests count for the limits per person and per form.
-- CreateTable
CREATE TABLE "project_forms" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "token" VARCHAR(32) NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "title" VARCHAR(80) NOT NULL,
    "intro" VARCHAR(500) NOT NULL DEFAULT '',
    "ask_description" BOOLEAN NOT NULL DEFAULT true,
    "ask_due" BOOLEAN NOT NULL DEFAULT false,
    "assignee_id" UUID,
    "column_id" UUID,
    "label_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "set_up_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_forms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "form_requests" (
    "id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "task_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_forms_project_id_key" ON "project_forms"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_forms_token_key" ON "project_forms"("token");

-- CreateIndex
CREATE INDEX "project_forms_assignee_id_idx" ON "project_forms"("assignee_id");

-- CreateIndex
CREATE INDEX "project_forms_column_id_idx" ON "project_forms"("column_id");

-- CreateIndex
CREATE INDEX "project_forms_set_up_by_id_idx" ON "project_forms"("set_up_by_id");

-- CreateIndex
CREATE INDEX "form_requests_form_id_created_at_idx" ON "form_requests"("form_id", "created_at");

-- CreateIndex
CREATE INDEX "form_requests_user_id_created_at_idx" ON "form_requests"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "form_requests_task_id_idx" ON "form_requests"("task_id");

-- AddForeignKey
ALTER TABLE "project_forms" ADD CONSTRAINT "project_forms_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_forms" ADD CONSTRAINT "project_forms_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_forms" ADD CONSTRAINT "project_forms_column_id_fkey" FOREIGN KEY ("column_id") REFERENCES "columns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_forms" ADD CONSTRAINT "project_forms_set_up_by_id_fkey" FOREIGN KEY ("set_up_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "project_forms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_requests" ADD CONSTRAINT "form_requests_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

