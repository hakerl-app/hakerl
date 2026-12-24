import { hasProjectRole, type ProjectDetails } from "@hakerl/shared";
import { NotebookPenIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { NotFoundPage } from "@/routes/not-found";
import { ProjectSubpage } from "@/tasks/project-subpage";

import { NewNoteDialog } from "./new-note-dialog";
import { useNotes } from "./queries";

/** The notes of a project or list (C19), by title. The inbox has none. */
export function NotesPage() {
  const { t } = useTranslation();
  return (
    <ProjectSubpage title={t("notes.heading")}>
      {(project) =>
        project.kind === "INBOX" ? <NotFoundPage /> : <NotesContent project={project} />
      }
    </ProjectSubpage>
  );
}

function NotesContent({ project }: { project: ProjectDetails }) {
  const { t, i18n } = useTranslation();
  const notes = useNotes(project.id);
  const [creating, setCreating] = useState(false);
  const day = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });
  const canEdit = hasProjectRole(project.role, "EDIT") && project.archivedAt === null;
  const create = canEdit ? (
    <Button
      type="button"
      className="self-start"
      onClick={() => {
        setCreating(true);
      }}
    >
      <PlusIcon aria-hidden="true" />
      {t("notes.create")}
    </Button>
  ) : null;

  return (
    <>
      <p className="text-muted-foreground">{t("notes.hint")}</p>
      <FormError message={notes.error ? errorMessage(t, notes.error) : null} />
      {notes.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {notes.data?.length === 0 ? (
        <EmptyState
          icon={NotebookPenIcon}
          title={t("empty.notes.title")}
          text={t(canEdit ? "empty.notes.text" : "empty.notes.textReader")}
          action={create}
        />
      ) : null}
      {notes.data && notes.data.length > 0 ? (
        <>
          {create}
          <ul aria-label={t("notes.heading")} className="flex flex-col">
            {notes.data.map((note) => (
              <li key={note.id} className="border-b">
                <Link
                  to={`/projects/${project.id}/notes/${note.id}`}
                  className="flex min-h-11 flex-col gap-0.5 rounded-md py-2.5"
                >
                  <span className="font-medium break-words">{note.title}</span>
                  {note.excerpt ? (
                    <span className="line-clamp-2 break-words text-muted-foreground">
                      {note.excerpt}
                    </span>
                  ) : null}
                  <span className="text-sm text-muted-foreground">
                    {t("notes.changedBy", {
                      date: day.format(new Date(note.updatedAt)),
                      name: note.updatedBy?.name ?? t("common.deletedAccount"),
                    })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {creating ? (
        <NewNoteDialog
          projectId={project.id}
          onClose={() => {
            setCreating(false);
          }}
        />
      ) : null}
    </>
  );
}
