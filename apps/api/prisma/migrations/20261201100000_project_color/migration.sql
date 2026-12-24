-- The colour of a project (C15): one of the colours of the labels without red, or none.
ALTER TABLE "projects" ADD COLUMN     "color" TEXT;
ALTER TABLE "projects" ADD CONSTRAINT "projects_color_known" CHECK ("color" IS NULL OR "color" IN ('blau', 'gruen', 'bernstein', 'violett'));
