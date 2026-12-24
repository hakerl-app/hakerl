-- Calendars of other programs in "Mein Tag" (F8).
CREATE TABLE "external_calendars" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "url_sealed" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "events" JSONB NOT NULL DEFAULT '[]',
    "attempted_at" TIMESTAMPTZ(3) NOT NULL,
    "fetched_at" TIMESTAMPTZ(3),
    "problem" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "external_calendars_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "external_calendars_user_id_idx" ON "external_calendars"("user_id");
ALTER TABLE "external_calendars" ADD CONSTRAINT "external_calendars_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
