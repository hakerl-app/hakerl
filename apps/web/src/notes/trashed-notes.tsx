import { useId } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Row } from "@/routes/settings/section";

import { useNoteMutations, useNotesTrash } from "./queries";

/** The notes in the trash of a project (C19), below its tasks; nothing when there are none. */
export function TrashedNotes({ projectId }: { projectId: string }) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const trash = useNotesTrash(projectId);
  const { restore } = useNoteMutations(projectId);
  const day = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });
  const failure = trash.error ?? restore.error;
  const notes = trash.data ?? [];
  if (notes.length === 0 && !failure) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="text-md font-semibold">
        {t("notes.bin.heading")}
      </h2>
      <FormError message={failure ? errorMessage(t, failure) : null} />
      <ul className="flex flex-col gap-2">
        {notes.map((note) => (
          <Row key={note.id}>
            <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
              <span className="font-medium break-words">{note.title}</span>
              <span className="text-sm text-muted-foreground">
                {t("tasks.bin.deletedOn", { date: day.format(new Date(note.deletedAt)) })} ·{" "}
                {t("tasks.bin.purgeOn", { date: day.format(new Date(note.purgeAt)) })}
              </span>
            </div>
            <Button
              type="button"
              variant="secondary"
              disabled={restore.isPending}
              aria-label={t("tasks.bin.restoreLabel", { title: note.title })}
              onClick={() => {
                restore.mutate(note.id);
              }}
            >
              {t("tasks.bin.restore")}
            </Button>
          </Row>
        ))}
      </ul>
    </section>
  );
}
