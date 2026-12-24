import type { ProjectDetails } from "@hakerl/shared";
import { ArrowLeftIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";

import { usePageTitle } from "@/layout/page-title";
import { useProject } from "@/projects/queries";
import { NotFoundPage } from "@/routes/not-found";

/**
 * Frame of a page below a project (archive, trash): loads the project, sets the header and
 * offers the way back. Without access the page looks exactly like one that does not exist.
 */
export function ProjectSubpage({
  title,
  children,
}: {
  title: string;
  children: (project: ProjectDetails) => ReactNode;
}) {
  const { t } = useTranslation();
  const { projectId = "" } = useParams();
  const project = useProject(projectId);
  usePageTitle(project.data ? title : undefined, project.data?.name);

  if (project.isPending) return <p role="status">{t("common.loading")}</p>;
  if (!project.data) return <NotFoundPage text={t("projects.notFound")} />;
  return (
    <div className="flex max-w-180 flex-col gap-6">
      <Link
        to={`/projects/${project.data.id}`}
        className="flex min-h-11 items-center gap-2 self-start rounded-md font-medium text-secondary-foreground"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4.5" />
        {t("tasks.backTo", { project: project.data.name })}
      </Link>
      {children(project.data)}
    </div>
  );
}
