-- A14: relations between tasks (predecessor, "gehört zu", duplicate), also across projects.
-- At most one relation between two tasks and no circle of predecessors: the API checks both
-- under a lock. A task never relates to itself.

-- CreateEnum
CREATE TYPE "task_relation_type" AS ENUM ('BLOCKS', 'RELATES', 'DUPLICATES');

-- CreateTable
CREATE TABLE "task_relations" (
    "id" UUID NOT NULL,
    "from_task_id" UUID NOT NULL,
    "to_task_id" UUID NOT NULL,
    "type" "task_relation_type" NOT NULL,
    "creator_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_relations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_relations_to_task_id_idx" ON "task_relations"("to_task_id");

-- CreateIndex
CREATE UNIQUE INDEX "task_relations_from_task_id_to_task_id_key" ON "task_relations"("from_task_id", "to_task_id");

-- AddForeignKey
ALTER TABLE "task_relations" ADD CONSTRAINT "task_relations_from_task_id_fkey" FOREIGN KEY ("from_task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_relations" ADD CONSTRAINT "task_relations_to_task_id_fkey" FOREIGN KEY ("to_task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_relations" ADD CONSTRAINT "task_relations_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE "task_relations" ADD CONSTRAINT "task_relations_not_self" CHECK ("from_task_id" <> "to_task_id");
