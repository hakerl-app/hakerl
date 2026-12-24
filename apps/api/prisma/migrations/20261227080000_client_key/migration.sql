-- The key a device gives a new task (H2): sent twice, it is made once.
ALTER TABLE "tasks" ADD COLUMN "client_key" UUID;
CREATE UNIQUE INDEX "tasks_creator_id_client_key_key" ON "tasks"("creator_id", "client_key");
