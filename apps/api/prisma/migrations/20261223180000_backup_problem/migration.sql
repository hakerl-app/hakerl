-- I11: one more kind of notification for admins: there is no fresh backup of the server.

ALTER TYPE "NotificationType" ADD VALUE 'BACKUP_PROBLEM' BEFORE 'TASK_CREATED';
