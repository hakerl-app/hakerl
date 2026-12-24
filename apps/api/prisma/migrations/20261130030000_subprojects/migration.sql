-- C9: a project can lie under another one (Unterprojekte). Access is not inherited; the
-- rules (three levels, no circle, who may set it) live in the API.
ALTER TABLE "projects" ADD COLUMN "parent_id" UUID;

-- CreateIndex
CREATE INDEX "projects_parent_id_idx" ON "projects"("parent_id");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
