-- K11: a voluntary number of minutes per checklist item.
ALTER TABLE "subtasks" ADD COLUMN "minutes" INTEGER;

-- K11 and K15: two more AI functions in the log of calls.
ALTER TYPE "ai_function" ADD VALUE 'SHRED';
ALTER TYPE "ai_function" ADD VALUE 'RISK';
