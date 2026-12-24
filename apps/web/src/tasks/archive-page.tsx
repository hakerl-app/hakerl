import { hasProjectRole, type ProjectDetails } from "@hakerl/shared";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Row } from "@/routes/settings/section";

import { ProjectSubpage } from "./project-subpage";
import { useArchive, useUpdateTask } from "./queries";
import { TaskLink } from "./task-link";
import { EmptyState } from "@/components/empty-state";
import { ArchiveIcon } from "lucide-react";

/** The archive of a project (A13): done tasks that were put aside. */
export function ArchivePage() {
  const { t } = useTranslation();
  return (
    <ProjectSubpage title={t("tasks.archive.title")}>
      {(project) => <ArchiveContent project={project} />}
    </ProjectSubpage>
  );
}

function ArchiveContent({ project }: { project: ProjectDetails }) {
  const { t, i18n } = useTranslation();
  const archive = useArchive(project.id);
  const update = useUpdateTask();
  const canEdit = hasProjectRole(project.role, "EDIT");
  const day = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });
  const failure = archive.error ?? update.error;

  return (
    <>
      <p className="text-muted-foreground">{t("tasks.archive.hint")}</p>
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {archive.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {archive.data?.length === 0 ? (
        <EmptyState
          icon={ArchiveIcon}
          title={t("empty.archive.title")}
          text={t("empty.archive.text")}
        />
      ) : null}
      <ul className="flex flex-col gap-2">
        {archive.data?.map((task) => (
          <Row key={task.id}>
            <div className="flex min-w-0 flex-1 basis-56 flex-col">
              <TaskLink
                taskId={task.id}
                className="flex min-h-11 items-center rounded-md font-medium"
              >
                <span className="min-w-0 name-wrap">{task.title}</span>
              </TaskLink>
              {task.archivedAt ? (
                <span className="text-sm text-muted-foreground">
                  {t("tasks.archive.archivedOn", { date: day.format(new Date(task.archivedAt)) })}
                </span>
              ) : null}
            </div>
            {canEdit ? (
              <Button
                type="button"
                variant="secondary"
                disabled={update.isPending}
                aria-label={t("tasks.archive.unarchiveLabel", { title: task.title })}
                onClick={() => {
                  update.mutate({ id: task.id, changes: { archived: false } });
                }}
              >
                {t("tasks.archive.unarchive")}
              </Button>
            ) : null}
          </Row>
        ))}
      </ul>
    </>
  );
}
