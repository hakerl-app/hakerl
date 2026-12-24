-- K7: two more kinds of notification, for admins: the monthly budget of the AI is used up
-- to 80 %, or reached (docs/SPEC.md 6.2 and 7). PostgreSQL 12 and later add several values
-- to an enum in one migration.

ALTER TYPE "NotificationType" ADD VALUE 'AI_BUDGET_WARNING';
ALTER TYPE "NotificationType" ADD VALUE 'AI_BUDGET_REACHED';
