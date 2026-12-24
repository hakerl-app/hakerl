-- J8: the language of the interface and of the mails and push messages of a user.
ALTER TABLE "users" ADD COLUMN "language" TEXT NOT NULL DEFAULT 'de';
