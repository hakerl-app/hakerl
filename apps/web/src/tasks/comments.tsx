import { type CommentInfo, splitMentions, type TaskDetails } from "@hakerl/shared";
import { type ReactNode, use, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { Avatar } from "@/components/avatar";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Dock } from "@/layout/dock";
import { useIsPhone } from "@/lib/use-is-phone";
import { useTaskPeople } from "@/projects/queries";

import { CommentComposer } from "./comment-composer";
import { commentDraftKey, readCommentDraft } from "./comment-draft";
import { ComposerSlotContext } from "./composer-slot";
import { useCommentMutations, useComments } from "./queries";

/** A path to a task in a comment, e.g. in "Zusammengeführt mit „…“ (/tasks/…)" (K14). */
const TASK_PATH =
  /(\/tasks\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?![0-9a-z-])/;

/** Plain text with every path to a task as a link to it. */
function withTaskLinks(text: string): ReactNode {
  const pieces = text.split(TASK_PATH);
  if (pieces.length === 1) return text;
  // split() with a group: every second piece is a path.
  return pieces.map((piece, index) =>
    index % 2 === 1 ? (
      <Link key={index} to={piece} className="font-medium text-secondary-foreground underline">
        {piece}
      </Link>
    ) : (
      piece
    ),
  );
}

/** Text of a comment: line breaks kept, mentions set off. The "@" keeps them readable without colour. */
function CommentBody({ comment }: { comment: CommentInfo }) {
  const parts = splitMentions(
    comment.body,
    comment.mentions.map((mention) => mention.name),
  );
  return (
    <p className="break-words whitespace-pre-wrap">
      {parts.map((part, index) =>
        part.mention ? (
          <span
            key={index}
            className="rounded-sm bg-secondary px-1 font-semibold text-secondary-foreground"
          >
            {part.text}
          </span>
        ) : (
          <span key={index}>{withTaskLinks(part.text)}</span>
        ),
      )}
    </p>
  );
}

/** Comments of a task (A11): read, write with mentions, change and remove own ones. */
export function Comments({ task, canEdit }: { task: TaskDetails; canEdit: boolean }) {
  const phone = useIsPhone();
  const slot = use(ComposerSlotContext);
  const { t, i18n } = useTranslation();
  const comments = useComments(task.id);
  const user = useUser();
  const project = useTaskPeople(task);
  // Everybody with access to the project can be mentioned, except oneself.
  const people = (project.data ?? []).filter((person) => person.id !== user.id);
  const { create, update, remove } = useCommentMutations(task.id, task.projectId);
  const [editing, setEditing] = useState<string | null>(null);
  // A change to an own comment that was written and not saved the last time (V6): its field
  // is open again with that text. It does not take the focus: nobody asked for it just now.
  const [restored, setRestored] = useState(false);
  const [byUser, setByUser] = useState(false);
  if (!restored && comments.data) {
    setRestored(true);
    const left = comments.data.find(
      (comment) =>
        comment.canEdit && readCommentDraft(commentDraftKey(user.id, task.id, comment.id)),
    );
    if (left) setEditing(left.id);
  }
  /** Comment whose "Bearbeiten" button gets the focus back once its edit field has closed. */
  const [focusBack, setFocusBack] = useState<string | null>(null);
  const closeEditor = (commentId: string) => {
    setEditing(null);
    setFocusBack(commentId);
  };
  const when = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  const failure = comments.error ?? create.error ?? update.error ?? remove.error;

  const composer = (compact: boolean) => (
    <CommentComposer
      compact={compact}
      people={people}
      label={t("tasks.comments.write")}
      submitLabel={t("tasks.comments.send")}
      avatar={<Avatar name={user.name} initials={user.initials} decorative />}
      pending={create.isPending}
      draftKey={commentDraftKey(user.id, task.id)}
      onSubmit={(comment) => create.mutateAsync(comment)}
    />
  );
  return (
    <div className="flex flex-col gap-4">
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {comments.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {comments.data?.length === 0 ? (
        <p className="text-muted-foreground">{t("tasks.comments.none")}</p>
      ) : null}
      <ol className="flex flex-col gap-3">
        {comments.data?.map((comment) => {
          const date = when.format(new Date(comment.createdAt));
          // A deleted account (I6) leaves its comments without an author.
          const author = comment.author ?? { name: t("common.deletedAccount"), initials: "?" };
          const names = { name: author.name, date };
          return (
            <li key={comment.id}>
              <article
                aria-label={t("tasks.comments.by", { name: author.name })}
                className="flex flex-col gap-2 rounded-lg border bg-card p-3"
              >
                <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Avatar name={author.name} initials={author.initials} decorative />
                  <span className="font-semibold">{author.name}</span>
                  <time dateTime={comment.createdAt} className="text-sm text-muted-foreground">
                    {date}
                  </time>
                  {comment.editedAt ? (
                    <span className="text-sm text-muted-foreground">
                      · {t("tasks.comments.edited")}
                    </span>
                  ) : null}
                </header>
                {editing === comment.id ? (
                  <CommentComposer
                    people={people}
                    label={t("tasks.comments.editField")}
                    submitLabel={t("common.save")}
                    pending={update.isPending}
                    initialBody={comment.body}
                    initialMentions={comment.mentions}
                    draftKey={commentDraftKey(user.id, task.id, comment.id)}
                    focusOnMount={byUser}
                    onSubmit={(next) =>
                      update.mutateAsync({ id: comment.id, comment: next }).then(() => {
                        closeEditor(comment.id);
                      })
                    }
                    onCancel={() => {
                      closeEditor(comment.id);
                    }}
                  />
                ) : (
                  <>
                    <CommentBody comment={comment} />
                    {comment.canEdit || comment.canDelete ? (
                      <div className="flex flex-wrap gap-2">
                        {comment.canEdit ? (
                          <Button
                            type="button"
                            variant="plain"
                            aria-label={t("tasks.comments.editLabel", names)}
                            ref={(button) => {
                              if (button && focusBack === comment.id) {
                                button.focus();
                                setFocusBack(null);
                              }
                            }}
                            onClick={() => {
                              setByUser(true);
                              setEditing(comment.id);
                            }}
                          >
                            {t("tasks.comments.edit")}
                          </Button>
                        ) : null}
                        {comment.canDelete ? (
                          <ConfirmAction
                            variant="plain"
                            label={t("tasks.comments.deleteLabel", names)}
                            confirmLabel={t("common.confirmDelete")}
                            pending={remove.isPending}
                            onConfirm={() => {
                              remove.mutate(comment.id);
                            }}
                          >
                            {t("common.delete")}
                          </ConfirmAction>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                )}
              </article>
            </li>
          );
        })}
      </ol>
      {canEdit ? (
        // On a phone the field stays in sight at the lower edge (V39): below what scrolls in
        // the panel, or above the bottom bar when the task is a page of its own.
        phone ? (
          slot ? (
            createPortal(composer(true), slot)
          ) : (
            <Dock>{composer(true)}</Dock>
          )
        ) : (
          composer(false)
        )
      ) : null}
    </div>
  );
}
