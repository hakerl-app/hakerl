-- Two folders of one user never share a name, whatever the letter case (B5).
-- Prisma cannot describe an index over an expression, so it lives in this migration only.

-- CreateIndex
CREATE UNIQUE INDEX "folders_user_id_name_lower_key" ON "folders"("user_id", lower("name"));
