-- "Verbindung prüfen" (I12): the calls of the check in the log of AI calls, and the check
-- itself in the audit log.
ALTER TYPE "ai_function" ADD VALUE 'CHECK';
ALTER TYPE "audit_event_kind" ADD VALUE 'CONNECTION_CHECKED';
