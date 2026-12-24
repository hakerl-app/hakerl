import { ADMIN_NOTIFICATION_TYPES } from "@hakerl/shared";

import type { Prisma } from "../generated/prisma/client.js";
import { projectAccessibleWhere, taskVisibleWhere } from "../projects/project-access.js";

/**
 * Filter for "notifications of this user that the user may see right now" (spec 4.1):
 * one about neither a task nor a project, one about a task the user can still see and that is
 * not in the trash, or one about a project the user can still see; the kinds for admins only
 * while the user is an admin. The bell and the job that
 * sends e-mails and push messages both use it, so that nothing goes out that the bell would
 * hide.
 */
export function notificationVisibleWhere(
  userId: string,
  role: "ADMIN" | "MEMBER",
): Prisma.NotificationWhereInput {
  const project = projectAccessibleWhere(userId);
  return {
    userId,
    // The kinds about the AI budget are for admins: an admin who became a member does not
    // see those of before either.
    ...(role === "ADMIN" ? {} : { type: { notIn: [...ADMIN_NOTIFICATION_TYPES] } }),
    OR: [
      { taskId: null, projectId: null },
      // A task is seen through its own project or a further one (A17).
      { task: { deletedAt: null, ...taskVisibleWhere(userId) } },
      { taskId: null, project },
    ],
  };
}
