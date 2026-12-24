import { hasProjectRole, type ProjectDetails, TRASH_DAYS } from "@hakerl/shared";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { NotFoundPage } from "@/routes/not-found";
import { Row } from "@/routes/settings/section";

import { ProjectSubpage } from "./project-subpage";
import { useTrash, useTrashMutations } from "./queries";
import { TrashedNotes } from "@/notes/trashed-notes";
import { EmptyState } from "@/components/empty-state";
import { Trash2Icon } from "lucide-react";

/** The trash of a project (A13): restore within 30 days; the owner may delete for good. */
export function TrashPage() {
  const { t } = useTranslation();
  return (
    <ProjectSubpage title={t("tasks.bin.title")}>
      {(project) =>
        // Readers have no trash: for them the page does not exist, and nothing is requested.
        hasProjectRole(project.role, "EDIT") ? <TrashContent project={project} /> : <NotFoundPage />
      }
    </ProjectSubpage>
  );
}

function TrashContent({ project }: { project: ProjectDetails }) {
  const { t, i18n } = useTranslation();
  const trash = useTrash(project.id, true);
  const { restore, purge } = useTrashMutations(project.id);
  const isOwner = project.role === "OWNER";
  const day = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });
  const failure = trash.error ?? restore.error ?? purge.error;
  const busy = restore.isPending || purge.isPending;

  return (
    <>
      <p className="text-muted-foreground">
        {t("tasks.bin.hint", { days: TRASH_DAYS })} {isOwner ? "" : t("tasks.bin.ownerHint")}
      </p>
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {trash.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {trash.data?.length === 0 ? (
        <EmptyState
          icon={Trash2Icon}
          title={t("empty.bin.title")}
          text={t("empty.bin.text", { days: TRASH_DAYS })}
        />
      ) : null}
      <ul className="flex flex-col gap-2">
        {trash.data?.map((task) => (
          <Row key={task.id}>
            <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
              <span className="font-medium break-words">{task.title}</span>
              <span className="text-sm text-muted-foreground">
                {t("tasks.bin.deletedOn", { date: day.format(new Date(task.deletedAt)) })} ·{" "}
                {t("tasks.bin.purgeOn", { date: day.format(new Date(task.purgeAt)) })}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                aria-label={t("tasks.bin.restoreLabel", { title: task.title })}
                onClick={() => {
                  restore.mutate(task.id);
                }}
              >
                {t("tasks.bin.restore")}
              </Button>
              {isOwner ? (
                <ConfirmAction
                  variant="plain"
                  label={t("tasks.bin.purgeLabel", { title: task.title })}
                  confirmLabel={t("tasks.bin.confirmPurge")}
                  pending={busy}
                  onConfirm={() => {
                    purge.mutate(task.id);
                  }}
                >
                  {t("tasks.bin.purge")}
                </ConfirmAction>
              ) : null}
            </div>
          </Row>
        ))}
      </ul>
      <TrashedNotes projectId={project.id} />
    </>
  );
}
