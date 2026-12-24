import type { AutomationAction, RuleTrigger } from "@hakerl/shared";

import { ApiError } from "../common/api-error.js";
import type { PrismaService } from "../database/prisma.service.js";
import type { ProjectsService } from "../projects/projects.service.js";

/**
 * Checks what buttons and rules name against their project when they are saved (E3, E4): only
 * people with access to it, labels that exist, columns of its board. A typo is caught early;
 * what goes later (a person loses access, a column is deleted) is left out when they run.
 */
export async function checkAgainstProject(
  prisma: PrismaService,
  projects: ProjectsService,
  projectId: string,
  actions: readonly AutomationAction[],
  trigger?: RuleTrigger,
): Promise<void> {
  const people = [
    ...actions.flatMap((action) => (action.kind === "ASSIGN" ? [action.userId] : [])),
    ...(trigger?.kind === "ASSIGNED" && trigger.userId !== null ? [trigger.userId] : []),
  ];
  if (people.length > 0) {
    const allowed = new Set(
      (await projects.peopleWithAccess(projectId)).map((person) => person.id),
    );
    if (people.some((id) => !allowed.has(id))) {
      throw new ApiError(
        400,
        "ASSIGNEE_WITHOUT_ACCESS",
        "Only people with access to the project can be named",
      );
    }
  }
  const labels = [
    ...new Set([
      ...actions.flatMap((action) =>
        action.kind === "ADD_LABEL" || action.kind === "REMOVE_LABEL" ? [action.labelId] : [],
      ),
      ...(trigger?.kind === "LABEL_ADDED" ? [trigger.labelId] : []),
    ]),
  ];
  if (
    labels.length > 0 &&
    (await prisma.label.count({ where: { id: { in: labels } } })) !== labels.length
  ) {
    throw new ApiError(400, "UNKNOWN_LABEL", "A label does not exist");
  }
  const columns = [
    ...new Set([
      ...actions.flatMap((action) => (action.kind === "MOVE_TO_COLUMN" ? [action.columnId] : [])),
      ...(trigger && "columnId" in trigger && trigger.columnId !== null ? [trigger.columnId] : []),
    ]),
  ];
  if (
    columns.length > 0 &&
    (await prisma.column.count({ where: { id: { in: columns }, projectId } })) !== columns.length
  ) {
    throw new ApiError(400, "UNKNOWN_COLUMN", "The column is not one of the project");
  }
}
