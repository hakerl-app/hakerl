-- K8: when a user last moved to another time zone. For 24 hours after that, the daily limit
-- of AI calls counts the last 24 hours instead of the day of the new zone, so that changing
-- the zone cannot begin a new day at will.
ALTER TABLE "users" ADD COLUMN     "timezone_changed_at" TIMESTAMPTZ(3);
