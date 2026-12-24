-- Tasks by e-mail (F6): the key in the own address, e.g. aufgaben+k3y8x2m4q7ab@firma.at.
ALTER TABLE "users" ADD COLUMN "mail_key" TEXT;
CREATE UNIQUE INDEX "users_mail_key_key" ON "users"("mail_key");

-- The limit of 30 tasks by e-mail per person and hour counts the newest entries of a person.
CREATE INDEX "task_events_actor_id_created_at_idx" ON "task_events"("actor_id", "created_at");
