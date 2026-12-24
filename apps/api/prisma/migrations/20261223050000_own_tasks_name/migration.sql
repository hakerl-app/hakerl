-- V71: the inbox of a user is called "Meine Aufgaben" in the app. The name is fixed (it cannot
-- be changed by anybody), so every inbox gets the new one.
UPDATE "projects" SET "name" = 'Meine Aufgaben' WHERE "kind" = 'INBOX' AND "name" = 'Eingang';
