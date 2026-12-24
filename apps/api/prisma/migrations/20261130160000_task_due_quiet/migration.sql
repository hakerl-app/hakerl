-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "due_quiet" BOOLEAN NOT NULL DEFAULT false;


-- An imported task whose due date had already come is quiet: the daily check tells nobody
-- about it (F3). As soon as the due date changes, by whatever way, the usual messages apply.
CREATE FUNCTION tasks_due_quiet_reset() RETURNS trigger AS $$
BEGIN
  IF NEW.due_date IS DISTINCT FROM OLD.due_date OR NEW.due_at IS DISTINCT FROM OLD.due_at THEN
    NEW.due_quiet := false;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER tasks_due_quiet_reset
  BEFORE UPDATE OF due_date, due_at ON "tasks"
  FOR EACH ROW
  WHEN (OLD.due_quiet)
  EXECUTE FUNCTION tasks_due_quiet_reset();
