import { useId } from "react";
import { useTranslation } from "react-i18next";

import { GroupHead } from "@/components/group-head";
import { useWaitingApprovals } from "@/tasks/approval-queries";
import { TaskLink } from "@/tasks/task-link";

/**
 * What waits for the user's word (D13), above the tasks of the day: others cannot go on
 * without it. The answer is given in the task. Without a request there is no section.
 */
export function WaitingApprovals() {
  const { t } = useTranslation();
  const headingId = useId();
  const { data = [] } = useWaitingApprovals();
  if (data.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <GroupHead id={headingId} count={data.length}>
        {t("approvals.waiting")}
      </GroupHead>
      <ul className="flex flex-col">
        {data.map((approval) => (
          <li key={approval.id} className="border-b">
            <TaskLink
              taskId={approval.taskId}
              className="flex min-h-15 min-w-0 flex-col justify-center gap-0.5 rounded-md py-1.5 font-medium"
            >
              <span className="name-wrap">{approval.title}</span>
              <span className="name-wrap text-sm font-normal text-muted-foreground">
                {t("approvals.waitingFrom", {
                  name: approval.askedBy?.name ?? t("common.deletedAccount"),
                })}
                {approval.question ? ` · ${approval.question}` : ""}
              </span>
            </TaskLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
