-- CreateTable
CREATE TABLE "saved_filters" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "project_id" UUID,
    "filter" JSONB NOT NULL,
    "grouping" TEXT NOT NULL DEFAULT 'column',
    "view" TEXT,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "saved_filters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "favorites" (
    "user_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "favorites_pkey" PRIMARY KEY ("user_id","project_id")
);

-- CreateIndex
CREATE INDEX "saved_filters_user_id_position_idx" ON "saved_filters"("user_id", "position");

-- CreateIndex
CREATE INDEX "saved_filters_project_id_idx" ON "saved_filters"("project_id");

-- CreateIndex
CREATE INDEX "favorites_user_id_position_idx" ON "favorites"("user_id", "position");

-- CreateIndex
CREATE INDEX "favorites_project_id_idx" ON "favorites"("project_id");

-- AddForeignKey
ALTER TABLE "saved_filters" ADD CONSTRAINT "saved_filters_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_filters" ADD CONSTRAINT "saved_filters_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Two saved filters of one user never share a name, whatever the letter case (B7).
-- Prisma cannot describe an index over an expression, so it lives in this migration only.
CREATE UNIQUE INDEX "saved_filters_user_id_name_lower_key" ON "saved_filters"("user_id", lower("name"));

-- The grouping and the look are names from packages/shared; the API checks them, and so does
-- the database.
ALTER TABLE "saved_filters" ADD CONSTRAINT "saved_filters_grouping_check"
    CHECK ("grouping" IN ('column', 'person', 'label', 'priority', 'due', 'customer'));
ALTER TABLE "saved_filters" ADD CONSTRAINT "saved_filters_view_check"
    CHECK ("view" IS NULL OR "view" IN ('board', 'list', 'table', 'calendar'));
