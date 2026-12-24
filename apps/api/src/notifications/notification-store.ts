import type { NotificationType } from "@hakerl/shared";

import type { Prisma } from "../generated/prisma/client.js";
import type { Prefs } from "./notification-prefs.js";

/** A notification to store, before it is known which channels it takes. */
export type NotificationRow = Omit<Prisma.NotificationCreateManyInput, "showInApp" | "type">;

/**
 * Stores notifications of one kind with their ways out, in the transaction of the caller: the
 * notification itself (shown at the bell when the user wants the app) and one delivery per
 * channel beside the app that is on for the user and can deliver (D4, D5). Every writer of
 * notifications goes through here. A row whose dedupe key is stored already is skipped.
 *
 * @param prefs what each recipient wants, from resolvePrefs(); rows of others are left out
 * @returns the stored notifications
 */
export async function storeNotifications(
  tx: Prisma.TransactionClient,
  type: NotificationType,
  rows: readonly NotificationRow[],
  prefs: ReadonlyMap<string, Prefs>,
): Promise<{ id: string; userId: string }[]> {
  const wanted = rows.filter((row) => prefs.has(row.userId));
  if (wanted.length === 0) return [];
  const stored = await tx.notification.createManyAndReturn({
    data: wanted.map((row) => ({
      ...row,
      type,
      showInApp: prefs.get(row.userId)?.on.inApp ?? false,
    })),
    // The same event found again by a repeated check (dedupeKey) is not stored twice.
    skipDuplicates: true,
    select: { id: true, userId: true },
  });
  if (stored.length === 0) return stored;
  const deliveries = stored.flatMap((notification) => {
    const want = prefs.get(notification.userId);
    if (!want) return [];
    return [
      ...(want.on.email
        ? [
            {
              notificationId: notification.id,
              channel: "EMAIL" as const,
              // The daily mail collects them; the job of the day sends them at 07:00. A
              // reminder is meant for its moment: it goes at once in either mode.
              state:
                want.emailMode === "DAILY" && type !== "REMINDER"
                  ? ("DIGEST" as const)
                  : ("PENDING" as const),
            },
          ]
        : []),
      ...(want.on.push ? [{ notificationId: notification.id, channel: "PUSH" as const }] : []),
    ];
  });
  if (deliveries.length > 0) {
    await tx.notificationDelivery.createMany({ data: deliveries, skipDuplicates: true });
  }
  return stored;
}
