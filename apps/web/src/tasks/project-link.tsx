import type { TaskDetails } from "@hakerl/shared";
import { ArrowRightIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { useInbox, useProjects } from "@/projects/queries";

/** The way from a task to where it lives: "Zum Projekt …", "Zur Liste …" or "Zu „Meine Aufgaben“". */
export function ProjectLink({ task }: { task: TaskDetails }) {
  const { t } = useTranslation();
  const inbox = useInbox();
  const projects = useProjects();
  const kind = projects.data?.find((project) => project.id === task.projectId)?.kind;
  return (
    <Link
      to={`/projects/${task.projectId}`}
      className="flex min-h-11 items-center gap-2 self-start rounded-md font-medium text-secondary-foreground"
    >
      {inbox.data?.id === task.projectId
        ? t("tasks.toInbox")
        : t(kind === "LIST" ? "tasks.toList" : "tasks.toProject", { project: task.projectName })}
      <ArrowRightIcon aria-hidden="true" className="size-4.5" />
    </Link>
  );
}
