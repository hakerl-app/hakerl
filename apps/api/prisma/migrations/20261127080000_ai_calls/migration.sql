-- K6, K7: the AI switch of a project and the log of AI calls.
-- A call is logged with user, function, model, tokens and cost, never with its content.
-- The monthly budget and the daily limit per user are sums over ai_calls.
-- The AI settings themselves (switch, sealed API key, models, prices, limits) live in
-- system_settings under the key "ai".

-- CreateEnum
CREATE TYPE "ai_function" AS ENUM ('ELABORATE', 'PROJECT', 'SUMMARY', 'DAY_PLAN');

-- CreateEnum
CREATE TYPE "ai_outcome" AS ENUM ('OK', 'CANCELLED', 'INVALID', 'REFUSED', 'TIMEOUT', 'ERROR');

-- AlterTable
ALTER TABLE "projects" ADD COLUMN     "ai_enabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "ai_calls" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "function" "ai_function" NOT NULL,
    "model" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL,
    "output_tokens" INTEGER NOT NULL,
    "cost_usd" DECIMAL(12,6) NOT NULL,
    "outcome" "ai_outcome" NOT NULL,
    "project_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_calls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_calls_created_at_idx" ON "ai_calls"("created_at");

-- CreateIndex
CREATE INDEX "ai_calls_user_id_created_at_idx" ON "ai_calls"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "ai_calls" ADD CONSTRAINT "ai_calls_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_calls" ADD CONSTRAINT "ai_calls_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

