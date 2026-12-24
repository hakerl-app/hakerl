import {
  hasProjectRole,
  NOTE_BODY_MAX,
  NOTE_TITLE_MAX,
  type NoteInfo,
  type ProjectDetails,
} from "@hakerl/shared";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeftIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { type SyntheticEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useBeforeUnload, useNavigate, useParams } from "react-router";

import { ApiRequestError } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { usePageTitle } from "@/layout/page-title";
import { useOfferUndo } from "@/layout/undo-context";
import { useProject } from "@/projects/queries";
import { NotFoundPage } from "@/routes/not-found";
import { Markdown } from "@/tasks/markdown";

import { draftOf, keepDraft, type NoteDraft } from "./drafts";
import { NoteTasks } from "./note-tasks";
import { restoreNote, useNote, useNoteMutations } from "./queries";

/** One note (C19): its text to read, a form to change it, and the tasks it names. */
export function NotePage() {
  const { t } = useTranslation();
  const { projectId = "", noteId = "" } = useParams();
  const project = useProject(projectId);
  const note = useNote(projectId, noteId);
  usePageTitle(note.data && project.data ? note.data.title : undefined, project.data?.name);

  if (project.isPending || note.isPending) return <p role="status">{t("common.loading")}</p>;
  // A note asked for below another project than its own does not exist there.
  if (!project.data || note.data?.projectId !== project.data.id) {
    return <NotFoundPage text={t("notes.notFound")} />;
  }
  return <NoteContent key={note.data.id} project={project.data} note={note.data} />;
}

function NoteContent({ project, note }: { project: ProjectDetails; note: NoteInfo }) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const offerUndo = useOfferUndo();
  const { remove } = useNoteMutations(project.id);
  const canEdit = hasProjectRole(note.role, "EDIT") && project.archivedAt === null;
  // A note with a text not saved yet opens for writing; so does one that was just made.
  const [writing, setWriting] = useState(() => draftOf(user.id, note.id) !== null);
  const editButton = useRef<HTMLButtonElement>(null);
  const back = useRef(false);
  useEffect(() => {
    if (writing || !back.current) return;
    back.current = false;
    editButton.current?.focus();
  }, [writing]);
  const when = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  const list = `/projects/${project.id}/notes`;

  return (
    <div className="flex max-w-180 flex-col gap-6">
      <Link
        to={list}
        className="flex min-h-11 items-center gap-2 self-start rounded-md font-medium text-secondary-foreground"
      >
        <ArrowLeftIcon aria-hidden="true" className="size-4.5" />
        {t("notes.back")}
      </Link>
      {writing && canEdit ? (
        <NoteForm
          note={note}
          onDone={() => {
            back.current = true;
            setWriting(false);
          }}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 flex-1 basis-56 text-sm text-muted-foreground">
              {t("notes.changedBy", {
                date: when.format(new Date(note.updatedAt)),
                name: note.updatedBy?.name ?? t("common.deletedAccount"),
              })}
            </p>
            {canEdit ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  ref={editButton}
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setWriting(true);
                  }}
                >
                  <PencilIcon aria-hidden="true" />
                  {t("notes.edit")}
                </Button>
                <Button
                  type="button"
                  variant="plain"
                  tone="quiet"
                  disabled={remove.isPending}
                  onClick={() => {
                    remove.mutate(note, {
                      onSuccess: () => {
                        offerUndo({
                          text: t("notes.trashed", { title: note.title }),
                          undo: () => restoreNote(queryClient, note.id),
                        });
                        void navigate(list);
                      },
                    });
                  }}
                >
                  <Trash2Icon aria-hidden="true" />
                  {t("notes.toTrash")}
                </Button>
              </div>
            ) : null}
          </div>
          <FormError message={remove.error ? errorMessage(t, remove.error) : null} />
          {note.body.trim() ? (
            <Markdown text={note.body} />
          ) : (
            <p className="text-muted-foreground">{t("notes.empty")}</p>
          )}
        </>
      )}
      <NoteTasks note={note} canEdit={canEdit} />
    </div>
  );
}

/**
 * The form of a note. It names the version it started from: when somebody else saved in
 * between, nothing is overwritten. Both texts then stand here, and the person writing decides
 * which one stays.
 */
function NoteForm({ note, onDone }: { note: NoteInfo; onDone: () => void }) {
  const { t } = useTranslation();
  const user = useUser();
  const { save } = useNoteMutations(note.projectId);
  const bodyId = useId();
  const hintId = useId();
  const theirsId = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState<NoteDraft>(
    () =>
      draftOf(user.id, note.id) ?? { version: note.version, title: note.title, body: note.body },
  );
  /** The note as it was when writing began, to tell whether anything was changed. */
  const [base, setBase] = useState(note);
  const dirty = draft.title !== base.title || draft.body !== base.body;
  // Somebody else saved. Without a change of one's own the form simply follows.
  const changed = note.version !== draft.version && !save.isPending;
  if (changed && !dirty) {
    setBase(note);
    setDraft({ version: note.version, title: note.title, body: note.body });
  }
  const conflict = changed && dirty;
  const refused = save.error instanceof ApiRequestError && save.error.code === "NOTE_CHANGED";

  const change = (next: Partial<NoteDraft>) => {
    const value = { ...draft, ...next };
    setDraft(value);
    keepDraft(user.id, note.id, value);
  };
  useEffect(() => {
    // The writing begins at the end of the text.
    const field = area.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, []);
  useBeforeUnload(
    useCallback(
      (event) => {
        if (dirty) event.preventDefault();
      },
      [dirty],
    ),
  );

  const close = () => {
    keepDraft(user.id, note.id, null);
    onDone();
  };
  /** Saves over `version`: the one the form started from, or knowingly the newer one. */
  const store = (version: number) => {
    if (save.isPending || draft.title.trim() === "") return;
    save.mutate(
      { id: note.id, version, title: draft.title.trim(), body: draft.body },
      { onSuccess: close },
    );
  };
  const other = note.updatedBy?.name ?? t("common.deletedAccount");

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event: SyntheticEvent) => {
        event.preventDefault();
        if (!conflict) store(draft.version);
      }}
    >
      {conflict ? (
        <section
          aria-label={t("notes.conflict.label")}
          className="flex flex-col gap-3 rounded-lg border bg-card p-4"
        >
          <p role="alert" className="font-medium">
            {t("notes.conflict.text", { name: other })}
          </p>
          {note.title === draft.title ? null : (
            <p className="break-words">{t("notes.conflict.theirTitle", { title: note.title })}</p>
          )}
          <div className="flex flex-col gap-1.5">
            <label htmlFor={theirsId} className="field-label">
              {t("notes.conflict.theirs", { name: other })}
            </label>
            {/* A field to read only: it scrolls with the keyboard, and its text can be copied. */}
            <textarea
              id={theirsId}
              readOnly
              className="min-h-40 field field-area w-full"
              value={note.body}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={draft.title.trim() === ""}
              onClick={() => {
                store(note.version);
              }}
            >
              {t("notes.conflict.keepMine")}
            </Button>
            <Button type="button" variant="secondary" onClick={close}>
              {t("notes.conflict.takeTheirs")}
            </Button>
          </div>
        </section>
      ) : null}
      <FormField
        label={t("notes.title")}
        maxLength={NOTE_TITLE_MAX}
        value={draft.title}
        error={draft.title.trim() === "" ? t("notes.titleMissing") : undefined}
        onChange={(event) => {
          change({ title: event.target.value });
        }}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={bodyId} className="field-label">
          {t(conflict ? "notes.conflict.mine" : "notes.body")}
        </label>
        <textarea
          ref={area}
          id={bodyId}
          aria-describedby={hintId}
          className="min-h-80 field field-area w-full"
          maxLength={NOTE_BODY_MAX}
          value={draft.body}
          onChange={(event) => {
            change({ body: event.target.value });
          }}
        />
        <p id={hintId} className="text-sm text-muted-foreground">
          {t("notes.bodyHint")}
        </p>
      </div>
      {/* That somebody was faster stands above, with both texts. */}
      <FormError message={save.error && !refused ? errorMessage(t, save.error) : null} />
      {conflict ? null : (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={save.isPending || draft.title.trim() === ""}>
            {t("common.save")}
          </Button>
          <Button type="button" variant="secondary" disabled={save.isPending} onClick={close}>
            {t("common.cancel")}
          </Button>
        </div>
      )}
    </form>
  );
}
