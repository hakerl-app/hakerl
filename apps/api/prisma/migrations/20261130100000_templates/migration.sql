-- CreateEnum
CREATE TYPE "template_visibility" AS ENUM ('PRIVATE', 'TEAM');

-- CreateTable
CREATE TABLE "task_templates" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "visibility" "template_visibility" NOT NULL DEFAULT 'PRIVATE',
    "content" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "task_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_templates" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "visibility" "template_visibility" NOT NULL DEFAULT 'PRIVATE',
    "content" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_templates_owner_id_idx" ON "task_templates"("owner_id");

-- CreateIndex
CREATE INDEX "task_templates_visibility_idx" ON "task_templates"("visibility");

-- CreateIndex
CREATE INDEX "project_templates_owner_id_idx" ON "project_templates"("owner_id");

-- CreateIndex
CREATE INDEX "project_templates_visibility_idx" ON "project_templates"("visibility");

-- AddForeignKey
ALTER TABLE "task_templates" ADD CONSTRAINT "task_templates_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_templates" ADD CONSTRAINT "project_templates_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Two templates of one kind and one owner never share a name, whatever the letter case
-- (E1, E2). Prisma cannot describe an index over an expression, so it lives here only.
CREATE UNIQUE INDEX "task_templates_owner_id_name_lower_key" ON "task_templates"("owner_id", lower("name"));
CREATE UNIQUE INDEX "project_templates_owner_id_name_lower_key" ON "project_templates"("owner_id", lower("name"));
