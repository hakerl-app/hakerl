-- The schedule of "Mein Tag" (B14): when on the day, in minutes after midnight, and for how long.
ALTER TABLE "my_day_entries" ADD COLUMN "start_minute" INTEGER,
ADD COLUMN "minutes" INTEGER;
ALTER TABLE "my_day_entries" ADD CONSTRAINT "my_day_entries_time_check" CHECK (
  ("start_minute" IS NULL) = ("minutes" IS NULL)
  AND ("start_minute" IS NULL OR ("start_minute" >= 0 AND "minutes" > 0 AND "start_minute" + "minutes" <= 1440))
);
