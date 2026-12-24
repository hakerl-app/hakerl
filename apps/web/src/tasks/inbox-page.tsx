import { hasProjectRole, type ProjectInfo } from "@hakerl/shared";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { CaptureButton } from "@/ai/capture-button";
import { TidyUpStart } from "@/flows/tidy-start";
import { HeaderActions } from "@/layout/header-actions";
import { SelectionBar } from "@/selection/selection-bar";
import { SelectionProvider, SelectToggle } from "@/selection/selection";
import { useIsPhone } from "@/lib/use-is-phone";
import { ProjectMenu } from "@/projects/project-menu";
import { useInbox } from "@/projects/queries";

import { useArchiveDone, useBoard } from "./queries";
import { TaskList } from "./task-list";
import { ClipboardListIcon } from "lucide-react";

/** The inbox (B3): where quickly noted tasks wait until they move to a project. */
export function InboxPage() {
  const { t } = useTranslation();
  const inbox = useInbox();

  if (inbox.isPending) return <p role="status">{t("common.loading")}</p>;
  if (inbox.isError) return <FormError message={errorMessage(t, inbox.error)} />;
  return (
    // The tasks of the inbox can be chosen and changed together (G4).
    <SelectionProvider>
      <InboxContent inboxId={inbox.data.id} />
    </SelectionProvider>
  );
}

function InboxContent({ inboxId }: { inboxId: string }) {
  const { t } = useTranslation();
  const inbox = useInbox();
  const board = useBoard(inboxId);
  const archiveDone = useArchiveDone(inboxId);
  const phone = useIsPhone();
  // What "Verschieben" in a row did last (U3): said in words, with the way to the target.
  const [moved, setMoved] = useState<{ title: string; target: ProjectInfo } | null>(null);
  if (!inbox.data) return null;
  const role = inbox.data.role;
  // "Aufräumen" (B11) goes through the open tasks of the inbox in the order of the list.
  const open = (board.data?.tasks ?? [])
    .filter((task) => !task.done)
    .sort((a, b) => a.position - b.position)
    .map((task) => ({ ...task, role }));
  const tidy = (variant: "secondary" | "plain") => (
    <TidyUpStart source="inbox" tasks={open} variant={variant} />
  );
  return (
    <div className="flex max-w-180 flex-col gap-4">
      {/* The inbox has the menu too, with its archive and its trash (U4). */}
      <HeaderActions>
        {phone ? null : <CaptureButton variant="secondary" />}
        {phone ? null : tidy("secondary")}
        {phone || open.length === 0 ? null : <SelectToggle variant="secondary" />}
        <ProjectMenu
          project={inbox.data}
          canEdit={hasProjectRole(inbox.data.role, "EDIT")}
          hasDone={board.data?.tasks.some((task) => task.done) ?? false}
          onArchiveDone={() => {
            archiveDone.mutate();
          }}
        />
      </HeaderActions>
      <p className="text-muted-foreground">{t("pages.inbox.hint")}</p>
      {/* On a phone the header has one line for the title (V36): the button stands here. */}
      {phone ? (
        <div className="-my-2 flex flex-wrap">
          {tidy("plain")}
          <CaptureButton variant="plain" />
          {open.length === 0 ? null : <SelectToggle variant="plain" />}
        </div>
      ) : null}
      <FormError message={archiveDone.error ? errorMessage(t, archiveDone.error) : null} />
      <p role="status" className={archiveDone.data ? "text-muted-foreground" : "sr-only"}>
        {archiveDone.data
          ? t("tasks.archive.archivedCount", { count: archiveDone.data.count })
          : ""}
      </p>
      <div className={moved ? "flex flex-wrap items-center gap-x-3" : "sr-only"}>
        <p role="status" className="text-muted-foreground">
          {moved ? t("tasks.moveMenu.moved", { title: moved.title, name: moved.target.name }) : ""}
        </p>
        {moved ? (
          <Link
            to={`/projects/${moved.target.id}`}
            className="flex min-h-11 items-center rounded-md font-medium text-secondary-foreground underline"
          >
            {t("quickAdd.toTarget")}
          </Link>
        ) : null}
      </div>
      <TaskList
        projectId={inbox.data.id}
        role={inbox.data.role}
        empty={{
          icon: ClipboardListIcon,
          title: t("empty.inbox.title"),
          text: t("empty.inbox.text"),
        }}
        onMoved={(task, target) => {
          setMoved({ title: task.title, target });
        }}
      />
      <SelectionBar tasks={board.data?.tasks ?? []} />
    </div>
  );
}
