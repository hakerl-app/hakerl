-- Signing in with a Microsoft account (F2, docs/SPEC.md 4.21): the fixed id of the
-- Microsoft account (claim "oid" of the one directory), its address for display, and when
-- the connection was made.
ALTER TABLE "users" ADD COLUMN "microsoft_oid" TEXT,
ADD COLUMN "microsoft_name" TEXT,
ADD COLUMN "microsoft_linked_at" TIMESTAMPTZ(3);

CREATE UNIQUE INDEX "users_microsoft_oid_key" ON "users"("microsoft_oid");

-- How the first step of a sign-in with a second factor was done: "PASSWORD" or "MICROSOFT".
ALTER TABLE "login_tickets" ADD COLUMN "method" TEXT NOT NULL DEFAULT 'PASSWORD';

-- Audit log (I5): connecting and removing a Microsoft account.
ALTER TYPE "audit_event_kind" ADD VALUE 'MICROSOFT_LINKED';
ALTER TYPE "audit_event_kind" ADD VALUE 'MICROSOFT_UNLINKED';
