import type { ProjectFieldInfo, TaskSummary } from "@hakerl/shared";
import { useId } from "react";
import { useTranslation } from "react-i18next";

import { useUser } from "@/auth/user-context";
import { GroupHead } from "@/components/group-head";
import { useBoard } from "@/tasks/queries";

import { Board } from "./board";
import { type Grouping, groupTasks, type TaskGroup } from "./filters";
import { useGroupName } from "./group-name";

interface SwimlanesProps {
  projectId: string;
  canEdit: boolean;
  grouping: Exclude<Grouping, "column">;
  /** The own fields of the project (A15): the values of a choice name its lanes. */
  fields?: readonly ProjectFieldInfo[];
  /** Hides the tasks that do not pass the filter (C3). */
  visible?: ((task: TaskSummary) => boolean) | undefined;
  /** No dragging while a filter is on, as on the board without lanes. */
  locked: boolean;
}

/**
 * The board in lanes (C8): one lane per person, label, priority, due date or customer, each
 * with all the columns and the cards of the lane. A task with two people or labels stands in
 * each of their lanes. Cards move between the columns and within their lane; the lane changes
 * with the task's own value, not by dragging.
 */
export function Swimlanes({
  projectId,
  canEdit,
  grouping,
  fields = [],
  visible,
  locked,
}: SwimlanesProps) {
  const { t } = useTranslation();
  const user = useUser();
  const board = useBoard(projectId);
  const nameOf = useGroupName(grouping);
  if (board.isPending) return <p role="status">{t("common.loading")}</p>;
  const tasks = board.data?.tasks ?? [];
  // Without any task there is no lane: the board itself, where new cards are added.
  if (tasks.length === 0) return <Board projectId={projectId} canEdit={canEdit} />;
  const shown = visible ? tasks.filter(visible) : tasks;
  if (shown.length === 0)
    return <p className="text-muted-foreground">{t("board.filter.nothing")}</p>;
  return (
    <div className="flex flex-col gap-8">
      {groupTasks(shown, grouping, new Date(), user.timezone, fields).map((group) => (
        <Lane
          key={group.key}
          group={group}
          name={nameOf(group)}
          projectId={projectId}
          canEdit={canEdit}
          locked={locked}
        />
      ))}
    </div>
  );
}

function Lane({
  group,
  name,
  projectId,
  canEdit,
  locked,
}: {
  group: TaskGroup;
  name: string;
  projectId: string;
  canEdit: boolean;
  locked: boolean;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const ids = new Set(group.tasks.map((task) => task.id));
  return (
    <section aria-labelledby={headingId} data-lane={group.key} className="flex flex-col gap-2">
      <GroupHead
        id={headingId}
        count={group.tasks.length}
        countLabel={t("nav.count", { count: group.tasks.length })}
      >
        {name}
      </GroupHead>
      <Board
        projectId={projectId}
        canEdit={canEdit}
        lane={name}
        visible={(task) => ids.has(task.id)}
        locked={locked}
      />
    </section>
  );
}
