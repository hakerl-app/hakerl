import type { NoteInfo } from "@hakerl/shared";
import { PlusIcon, XIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { TaskChoices } from "@/tasks/task-choices";
import { TaskLink } from "@/tasks/task-link";

import { useNoteLinks } from "./queries";

/** The tasks a note names (C19): links, and for who may change the note the ways to link. */
export function NoteTasks({ note, canEdit }: { note: NoteInfo; canEdit: boolean }) {
  const { t } = useTranslation();
  const headingId = useId();
  const { link, unlink } = useNoteLinks();
  const [picking, setPicking] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  if (note.tasks.length === 0 && !canEdit) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2 border-t pt-4">
      <h2 id={headingId} className="text-md font-semibold">
        {t("notes.tasks.heading")}
      </h2>
      {note.tasks.length > 0 ? (
        <ul aria-labelledby={headingId} className="flex flex-col">
          {note.tasks.map((task) => (
            <li key={task.id} className="flex min-h-11 items-center gap-3 border-b last:border-b-0">
              <TaskLink
                taskId={task.id}
                className={cn(
                  "flex min-h-11 min-w-0 flex-1 items-center rounded-sm font-medium hover:underline",
                  task.done && "text-muted-foreground line-through",
                )}
              >
                <span className="min-w-0 break-words">
                  {task.title}
                  {task.done ? <span className="sr-only">{t("tasks.relations.done")}</span> : null}
                </span>
              </TaskLink>
              {canEdit ? (
                <Button
                  type="button"
                  variant="icon"
                  disabled={unlink.isPending}
                  aria-label={t("notes.tasks.remove", { title: task.title })}
                  onClick={() => {
                    unlink.mutate(
                      { noteId: note.id, taskId: task.id },
                      // The row goes, and with it the focus: it moves on to the button below.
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
      <FormError message={unlink.error ? errorMessage(t, unlink.error) : null} />
      {canEdit ? (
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
          {t("notes.tasks.add")}
        </Button>
      ) : null}
      {picking ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setPicking(false);
          }}
          title={t("notes.tasks.add")}
          description={t("notes.tasks.pick", { title: note.title })}
          initialFocus={field}
          returnFocus={() => addButton.current}
        >
          <FormError message={link.error ? errorMessage(t, link.error) : null} />
          <TaskChoices
            projectId={note.projectId}
            projectName={note.projectName}
            taken={new Set(note.tasks.map((task) => task.id))}
            pending={link.isPending}
            field={field}
            onPick={(task) => {
              link.mutate(
                { noteId: note.id, taskId: task.id },
                {
                  onSuccess: () => {
                    setPicking(false);
                  },
                },
              );
            }}
          />
        </Dialog>
      ) : null}
    </section>
  );
}
