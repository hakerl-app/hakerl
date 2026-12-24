-- Full-text search (G1, docs/SPEC.md 4.6) in the German configuration of PostgreSQL.
-- Prisma cannot describe indexes over expressions, so they live in this migration only.
-- The expressions must stay exactly as apps/api/src/search/search.service.ts writes them.

-- CreateIndex
CREATE INDEX "tasks_title_search_idx" ON "tasks" USING GIN (to_tsvector('german', "title"));

-- CreateIndex
CREATE INDEX "tasks_description_search_idx" ON "tasks" USING GIN (to_tsvector('german', "description"));

-- CreateIndex
CREATE INDEX "subtasks_title_search_idx" ON "subtasks" USING GIN (to_tsvector('german', "title"));

-- CreateIndex
CREATE INDEX "comments_body_search_idx" ON "comments" USING GIN (to_tsvector('german', "body"));
