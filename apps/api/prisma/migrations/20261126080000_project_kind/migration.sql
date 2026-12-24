-- CreateEnum
CREATE TYPE "ProjectKind" AS ENUM ('PROJECT', 'LIST', 'INBOX');

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "kind" "ProjectKind" NOT NULL DEFAULT 'PROJECT';

-- Every user has at most one inbox (B3). Prisma cannot describe a partial index, so it lives
-- only in this migration.
CREATE UNIQUE INDEX "projects_one_inbox_per_owner" ON "projects"("owner_id") WHERE "kind" = 'INBOX';
