-- "Kürzel mit einer Taste" (W5, WCAG 2.1.4): on for everybody until switched off.
-- AlterTable
ALTER TABLE "users" ADD COLUMN     "single_key_shortcuts" BOOLEAN NOT NULL DEFAULT true;

