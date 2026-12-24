-- V76: how soft the picture behind the pages is drawn: none, soft or strong.
ALTER TABLE "users" ADD COLUMN "theme_blur" TEXT NOT NULL DEFAULT 'soft';
