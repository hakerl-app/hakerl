import type { ProjectDetails } from "@hakerl/shared";
import { useTranslation } from "react-i18next";
import { Navigate, useParams } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { ProjectTasks } from "@/board/project-tasks";
import { FormError } from "@/components/form-error";
import { usePageTitle } from "@/layout/page-title";
import { NotFoundPage } from "@/routes/not-found";

import { ArchiveNotice } from "./project-actions";
import { parentOf } from "./project-tree";
import { useProject, useProjectArchive, useProjects } from "./queries";
import { useArchiveNotice } from "./use-archive-notice";

/**
 * The page of a project or list: its tasks as a board or a list, and nothing below them (U4).
 * Settings, archive, trash, copying and archiving are reached from the menu in the header.
 */
export function ProjectPage() {
  const { t } = useTranslation();
  const { projectId = "" } = useParams();
  const project = useProject(projectId);
  // A subproject (C9) says below its title which project it lies in.
  const parent = parentOf(useProjects().data, project.data ?? {});
  usePageTitle(
    project.data?.name,
    parent ? t("projects.inParent", { name: parent.name }) : undefined,
  );

  if (project.isPending) return <p role="status">{t("common.loading")}</p>;
  if (!project.data) {
    // No access looks exactly like "does not exist".
    return <NotFoundPage text={t("projects.notFound")} />;
  }
  // The inbox has no details and no sharing: it lives on its own page (B3).
  if (project.data.kind === "INBOX") return <Navigate to="/inbox" replace />;
  return <ProjectContent key={project.data.id} project={project.data} />;
}

function ProjectContent({ project }: { project: ProjectDetails }) {
  const { t } = useTranslation();
  const archive = useProjectArchive();
  const { box, restored, expectChange } = useArchiveNotice(project);
  return (
    <div className="flex flex-col gap-4">
      <ArchiveNotice
        project={project}
        box={box}
        restored={restored}
        onChange={expectChange}
        archive={archive}
      />
      <FormError message={archive.archive.error ? errorMessage(t, archive.archive.error) : null} />
      <ProjectTasks
        project={project}
        onArchiveProject={() => {
          // The notice above takes the focus once the project is archived.
          expectChange("archived");
          archive.archive.mutate(project.id);
        }}
      />
    </div>
  );
}
