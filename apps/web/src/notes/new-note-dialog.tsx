import { NOTE_TITLE_MAX } from "@hakerl/shared";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormField } from "@/components/form-field";
import { FormDialog } from "@/components/ui/dialog";

import { keepDraft } from "./drafts";
import { useNoteMutations } from "./queries";

/** "Notiz anlegen" (C19): asks for the title only; the new note then opens for writing. */
export function NewNoteDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useUser();
  const { create } = useNoteMutations(projectId);
  const [title, setTitle] = useState("");
  const field = useRef<HTMLInputElement>(null);
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("notes.create")}
      initialFocus={field}
      submitLabel={t("notes.createSubmit")}
      disabled={title.trim() === ""}
      pending={create.isPending}
      error={create.error ? errorMessage(t, create.error) : null}
      onSubmit={() => {
        if (title.trim() === "" || create.isPending) return;
        create.mutate(
          { title: title.trim(), body: "" },
          {
            onSuccess: (note) => {
              keepDraft(user.id, note.id, { version: note.version, title: note.title, body: "" });
              void navigate(`/projects/${projectId}/notes/${note.id}`);
            },
          },
        );
      }}
    >
      <FormField
        ref={field}
        label={t("notes.title")}
        maxLength={NOTE_TITLE_MAX}
        value={title}
        onChange={(event) => {
          setTitle(event.target.value);
        }}
      />
    </FormDialog>
  );
}
