-- The weekly report by e-mail (D12): off until somebody asks for it.
ALTER TABLE "users"
  ADD COLUMN "week_mail" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "week_mail_sent_on" DATE;
