import { hasProjectRole, type TaskDetails } from "@hakerl/shared";
import { NotebookPenIcon, PlusIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useProjects } from "@/projects/queries";
import { Section } from "@/routes/settings/section";

import { useNoteLinks, useNotes, useTaskNotes } from "./queries";

/**
 * The notes that name a task (C19), in the view of the task. Who may change the task links it
 * with a note of its project; the notes of other projects are linked from there. Without a
 * note and without a way to link one the section is not there.
 */
export function TaskNotes({ task, canEdit }: { task: TaskDetails; canEdit: boolean }) {
  const { t } = useTranslation();
  const notes = useTaskNotes(task.id);
  const { link, unlink } = useNoteLinks();
  const [picking, setPicking] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const linked = notes.data ?? [];
  // The inbox is not among the projects: it has no notes to link with.
  const project = useProjects().data?.find((entry) => entry.id === task.projectId);
  const mayLink = canEdit && project !== undefined && hasProjectRole(project.role, "EDIT");
  if (linked.length === 0 && !mayLink && !notes.error) return null;
  return (
    <Section title={t("notes.heading")}>
      {linked.length > 0 ? (
        <ul aria-label={t("notes.heading")} className="flex flex-col">
          {linked.map((note) => (
            <li key={note.id} className="flex min-h-11 items-center gap-3 border-b last:border-b-0">
              <NotebookPenIcon
                aria-hidden="true"
                className="size-4.5 shrink-0 text-muted-foreground"
              />
              <Link
                to={`/projects/${note.projectId}/notes/${note.id}`}
                className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-sm py-1.5"
              >
                <span className="min-w-0 font-medium break-words hover:underline">
                  {note.title}
                </span>
                {note.projectId === task.projectId ? null : (
                  <span className="min-w-0 name-wrap text-sm text-muted-foreground">
                    {note.projectName}
                  </span>
                )}
              </Link>
              {mayLink && note.projectId === task.projectId ? (
                <Button
                  type="button"
                  variant="icon"
                  disabled={unlink.isPending}
                  aria-label={t("notes.ofTask.remove", { title: note.title })}
                  onClick={() => {
                    unlink.mutate(
                      { noteId: note.id, taskId: task.id },
                      { onSuccess: () => addButton.current?.focus() },
                    );
                  }}
                >
                  <XIcon aria-hidden="true" />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <FormError
        message={
          (notes.error ?? unlink.error) ? errorMessage(t, notes.error ?? unlink.error) : null
        }
      />
      {mayLink ? (
        <Button
          ref={addButton}
          type="button"
          variant="plain"
          tone="quiet"
          className="self-start"
          aria-haspopup="dialog"
          onClick={() => {
            link.reset();
            setPicking(true);
          }}
        >
          <PlusIcon aria-hidden="true" />
          {t("notes.ofTask.add")}
        </Button>
      ) : null}
      {picking ? (
        <NotePicker
          task={task}
          taken={new Set(linked.map((note) => note.id))}
          pending={link.isPending}
          error={link.error}
          onPick={(noteId) => {
            link.mutate(
              { noteId, taskId: task.id },
              {
                onSuccess: () => {
                  setPicking(false);
                },
              },
            );
          }}
          onClose={() => {
            setPicking(false);
          }}
          returnFocus={() => addButton.current}
        />
      ) : null}
    </Section>
  );
}

function NotePicker({
  task,
  taken,
  pending,
  error,
  onPick,
  onClose,
  returnFocus,
}: {
  task: TaskDetails;
  taken: ReadonlySet<string>;
  pending: boolean;
  error: Error | null;
  onPick: (noteId: string) => void;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const notes = useNotes(task.projectId);
  const choices = (notes.data ?? []).filter((note) => !taken.has(note.id));
  const failure = error ?? notes.error;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("notes.ofTask.add")}
      description={t("notes.ofTask.pick", { project: task.projectName })}
      returnFocus={returnFocus}
    >
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {notes.isPending ? <p role="status">{t("common.loading")}</p> : null}
      <ul aria-label={t("notes.ofTask.choices")} className="flex flex-col gap-1">
        {choices.map((note) => (
          <li key={note.id}>
            <button
              type="button"
              disabled={pending}
              className="flex min-h-11 w-full flex-col items-start justify-center rounded-md px-3 py-1.5 text-left hover:bg-well focus-visible:outline-2 focus-visible:outline-primary disabled:text-muted-foreground"
              onClick={() => {
                onPick(note.id);
              }}
            >
              <span className="font-medium break-words">{note.title}</span>
            </button>
          </li>
        ))}
      </ul>
      {notes.isSuccess && choices.length === 0 ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-muted-foreground">{t("notes.ofTask.noChoice")}</p>
          <Button asChild variant="secondary">
            <Link to={`/projects/${task.projectId}/notes`}>{t("notes.ofTask.toNotes")}</Link>
          </Button>
        </div>
      ) : null}
    </Dialog>
  );
}
