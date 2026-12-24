import { isFieldGrouping, TASK_PRIORITIES } from "@hakerl/shared";
import { useTranslation } from "react-i18next";

import { DUE_GROUPS, type Grouping, type TaskGroup } from "./filters";

/**
 * The heading of a group of tasks (C3, C8): a name from the data, or the words for "none" and
 * the like. The same for the sections of the list and the lanes of the board.
 */
export function useGroupName(grouping: Grouping): (group: TaskGroup) => string {
  const { t } = useTranslation();
  return (group) => {
    if (group.name !== null) return group.name;
    if (isFieldGrouping(grouping)) return t("board.filter.withoutValueOption");
    if (grouping === "priority") {
      return t(`tasks.priority.${TASK_PRIORITIES.find((entry) => entry === group.key) ?? "NONE"}`);
    }
    if (grouping === "due") {
      return t(`board.dueGroup.${DUE_GROUPS.find((entry) => entry === group.key) ?? "none"}`);
    }
    return t(
      grouping === "person"
        ? "board.group.nobody"
        : grouping === "label"
          ? "board.group.noLabel"
          : "board.group.noCustomer",
    );
  };
}
