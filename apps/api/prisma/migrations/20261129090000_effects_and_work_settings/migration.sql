-- Phase 8c, step 1: per user "Bewegung und Effekte" and "Töne" (J6, on by default), the
-- "Feierabend-Hinweis" (B13, off by default) and the voice of the AI in the own plan of the
-- day (K17). The two switches of the admin for images and speech input live in the AI
-- settings (system_settings), which need no change of the schema.
-- CreateEnum
CREATE TYPE "AiTone" AS ENUM ('FACTUAL', 'SERGEANT', 'CYNIC', 'ZEN');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "after_hours_guard" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "ai_tone" "AiTone" NOT NULL DEFAULT 'FACTUAL',
ADD COLUMN     "effects_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "sounds_enabled" BOOLEAN NOT NULL DEFAULT true;
