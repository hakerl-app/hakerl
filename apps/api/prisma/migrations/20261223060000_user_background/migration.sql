-- V72: the picture behind the pages, chosen under "Darstellung"; "none" is the plain surface.
ALTER TABLE "users" ADD COLUMN "theme_background" TEXT NOT NULL DEFAULT 'waves';
