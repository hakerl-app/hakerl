import { relativeReminderInstant } from "@hakerl/shared";

import type { Prisma } from "../generated/prisma/client.js";

/** Status of a reminder whose time was just set or moved. */
export function statusFor(
  remindAt: Date | null,
  now: Date,
): { status: "PENDING" | "EXPIRED"; handledAt: Date | null } {
  // A time that is already over never fires: nobody wants a reminder for the past.
  if (remindAt && remindAt.getTime() <= now.getTime()) return { status: "EXPIRED", handledAt: now };
  return { status: "PENDING", handledAt: null };
}

const dayOf = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

/**
 * Moves relative reminders after the thing they count from has changed: the due date of a
 * task, or the time zone of their owner (for due dates without a time of day). A reminder
 * whose new time lies ahead waits again, also when it had fired for the old time. A reminder
 * that was already handled keeps its outcome when the new time is over as well.
 *
 * Tasks in the trash are included: a task that comes back reminds at the right time.
 *
 * Runs inside the caller's transaction, so that the reminders move together with the change.
 */
export async function moveRelativeReminders(
  tx: Prisma.TransactionClient,
  where: { taskId: string } | { userId: string },
  now: Date,
): Promise<void> {
  const reminders = await tx.reminder.findMany({
    where: { ...where, kind: "RELATIVE" },
    select: {
      id: true,
      offsetMinutes: true,
      remindAt: true,
      status: true,
      user: { select: { timezone: true } },
      task: { select: { dueDate: true, dueAt: true } },
    },
  });
  for (const reminder of reminders) {
    const remindAt = relativeReminderInstant(
      { dueDate: dayOf(reminder.task.dueDate), dueAt: reminder.task.dueAt },
      reminder.offsetMinutes ?? 0,
      reminder.user.timezone,
    );
    if ((remindAt?.getTime() ?? null) === (reminder.remindAt?.getTime() ?? null)) continue;
    const next = statusFor(remindAt, now);
    if (next.status === "EXPIRED" && reminder.status !== "PENDING") {
      // Handled before, and the new time is over too: only the time changes.
      await tx.reminder.update({ where: { id: reminder.id }, data: { remindAt } });
      continue;
    }
    // First the reminder: this waits for a delivery run that holds the row. Then the
    // notification of an earlier firing lets go of the reminder. The link is unique, as a
    // guard against two notifications for one firing, and the reminder may fire once more.
    await tx.reminder.update({ where: { id: reminder.id }, data: { remindAt, ...next } });
    if (next.status === "PENDING") {
      await tx.notification.updateMany({
        where: { reminderId: reminder.id },
        data: { reminderId: null },
      });
    }
  }
}
