-- CreateTable
CREATE TABLE "folders" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "collapsed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "folders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "folder_items" (
    "user_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "folder_id" UUID NOT NULL,

    CONSTRAINT "folder_items_pkey" PRIMARY KEY ("user_id","project_id")
);

-- CreateIndex
CREATE INDEX "folders_user_id_position_idx" ON "folders"("user_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "folders_id_user_id_key" ON "folders"("id", "user_id");

-- CreateIndex
CREATE INDEX "folder_items_folder_id_idx" ON "folder_items"("folder_id");

-- AddForeignKey
ALTER TABLE "folders" ADD CONSTRAINT "folders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "folder_items" ADD CONSTRAINT "folder_items_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "folder_items" ADD CONSTRAINT "folder_items_folder_id_user_id_fkey" FOREIGN KEY ("folder_id", "user_id") REFERENCES "folders"("id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE;

