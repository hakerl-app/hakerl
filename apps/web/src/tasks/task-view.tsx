import { hasProjectRole, type TaskDetails } from "@hakerl/shared";
import { ArchiveIcon, XIcon } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { usePageTitle } from "@/layout/page-title";
import { useOfferUndo } from "@/layout/undo-context";
import { cn } from "@/lib/utils";
import { useMyDayToggle } from "@/my-day/use-my-day-toggle";
import { NotFoundPage } from "@/routes/not-found";
import { SubtasksAi } from "@/ai/subtasks-ai";
import { TaskAi } from "@/ai/task-ai";
import { TaskNotes } from "@/notes/task-notes";
import { Section } from "@/routes/settings/section";

import { TaskHistory } from "./task-history";
import { Approvals, OpenApproval } from "./approvals";
import { Attachments } from "./attachments";
import { Comments } from "./comments";
import { ProjectLink } from "./project-link";
import { restoreTask, useTask, useTrashTask, useUpdateTask } from "./queries";
import { Relations } from "./relations";
import { Subtasks } from "./subtasks";
import { TaskDescription } from "./task-description";
import { TaskButtons } from "./task-buttons";
import { TaskDetailRows } from "./task-details";
import { TaskHead, TaskTop } from "./task-head";
import { WatchersLine } from "./watch-button";

interface TaskViewProps {
  taskId: string;
  /**
   * Set when the task is shown in the panel over another page (U1): closes the panel. Without
   * it the task is a page of its own, reached by its address.
   */
  onClose?: (() => void) | undefined;
}

/** The task view (A1), in the panel or as a page of its own. */
export function TaskView({ taskId, onClose }: TaskViewProps) {
  const { t } = useTranslation();
  const task = useTask(taskId);
  // The page behind a panel keeps its own title in the header.
  usePageTitle(onClose ? undefined : task.data?.title, task.data?.projectName);

  if (task.isPending) {
    return (
      <>
        {onClose ? <PanelBar onClose={onClose} /> : null}
        <p role="status" className={onClose ? "px-4 md:px-6" : undefined}>
          {t("common.loading")}
        </p>
      </>
    );
  }
  // No access looks exactly like "does not exist".
  if (!task.data) {
    return onClose ? (
      <>
        <PanelBar onClose={onClose} />
        <p className="px-4 md:px-6">{t("tasks.notFound")}</p>
      </>
    ) : (
      <NotFoundPage text={t("tasks.notFound")} />
    );
  }
  return <TaskContent key={task.data.id} task={task.data} onClose={onClose} />;
}

/** The line at the top of the panel with the button that closes it. */
function PanelBar({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="sticky top-0 z-10 flex justify-end bg-background px-2 py-2 md:px-4">
      <Button type="button" variant="icon" aria-label={t("tasks.panel.close")} onClick={onClose}>
        <XIcon aria-hidden="true" />
      </Button>
    </div>
  );
}

function TaskContent({ task, onClose }: { task: TaskDetails; onClose: (() => void) | undefined }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const update = useUpdateTask(task.id);
  const trash = useTrashTask(task.projectId);
  const myDay = useMyDayToggle(task);
  const canEdit = hasProjectRole(task.role, "EDIT");
  // Leaving the task never asks (V6): title and description save by themselves, and a
  // comment that is not sent stays in the browser as a draft.
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  const failure = update.error ?? trash.error ?? myDay.failure;
  const offerUndo = useOfferUndo();
  const queryClient = useQueryClient();
  // Straight to the trash, without a question (V52): the notice after it has "Rückgängig",
  // and the trash of the project keeps the task for 30 days.
  const toTrash = () => {
    if (trash.isPending) return;
    trash.mutate(task.id, {
      onSuccess: () => {
        offerUndo({
          text: t("tasks.trashed", { title: task.title }),
          undo: () => restoreTask(queryClient, task.projectId, task.id),
        });
        // In the panel the page behind takes over; alone, the project does.
        if (onClose) onClose();
        else void navigate(`/projects/${task.projectId}`);
      },
    });
  };

  return (
    // A container: head and rows lay themselves out by the width of the view, not the window.
    // On a page of its own the task is as wide as in the panel: no field of it is wider than
    // 560 px (V13).
    <div className={cn("@container flex w-full flex-col", onClose ? null : "max-w-140")}>
      {onClose ? null : <ProjectLink task={task} />}
      {/*
        1. The top line with the place of the task and its buttons; in the panel it stays in
        sight while the rest scrolls. Below it the check and the title.
      */}
      <div className={onClose ? "sticky top-0 z-10 bg-background px-4 pt-2 md:px-6" : "pb-1"}>
        <TaskTop
          task={task}
          canEdit={canEdit}
          update={update}
          myDay={myDay}
          onClose={onClose}
          onTrash={toTrash}
        />
      </div>
      <div className={onClose ? "px-4 pt-1 md:px-6" : "pt-1"}>
        <TaskHead task={task} canEdit={canEdit} update={update} />
      </div>

      <div className={cn("flex flex-col gap-6", onClose ? "px-4 pb-4 md:px-6" : null)}>
        {/* Messages, notes and the details form one block; without a message it starts with the details. */}
        <div className="flex flex-col">
          <div className={failure ? "mb-4" : undefined}>
            <FormError message={failure ? errorMessage(t, failure) : null} />
          </div>
          {canEdit ? null : (
            <p className="mb-4 text-muted-foreground">
              {t(task.projectArchived ? "tasks.projectArchived" : "tasks.readOnly")}
            </p>
          )}
          {task.archivedAt ? (
            <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-card p-3">
              <p className="flex min-w-0 flex-1 basis-48 items-center gap-2 font-medium">
                <ArchiveIcon aria-hidden="true" className="size-4.5 shrink-0" />
                {t("tasks.archive.banner")}
              </p>
              {canEdit ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={update.isPending}
                  onClick={() => {
                    update.mutate({ id: task.id, changes: { archived: false } });
                  }}
                >
                  {t("tasks.archive.unarchive")}
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* 2. The details as compact rows. */}
          <TaskDetailRows task={task} canEdit={canEdit} />
          {/* The buttons of the project (E4): steps with one click, for who may edit. */}
          {canEdit ? <TaskButtons task={task} /> : null}
          {/* The request that waits for a yes or no (D13). */}
          <OpenApproval task={task} />
        </div>

        {/*
          3. The AI, where it is switched on, and the description. The button "KI" stands in
          the line of the heading (V69); an answer opens between that line and the text.
        */}
        <TaskAi task={task} canEdit={canEdit} />
        <Section title={t("tasks.description")} headClassName="min-h-control justify-center">
          <TaskDescription task={task} canEdit={canEdit} />
        </Section>

        {/* 4. to 6. Checklist, attachments, comments. */}
        <Section title={t("tasks.subtasks.heading")}>
          <Subtasks task={task} canEdit={canEdit} />
          {canEdit ? <SubtasksAi task={task} /> : null}
        </Section>

        <Section title={t("tasks.relations.heading")}>
          <Relations task={task} canEdit={canEdit} />
        </Section>

        <TaskNotes task={task} canEdit={canEdit} />

        <Section title={t("tasks.attachments.heading")}>
          <Attachments task={task} canEdit={canEdit} />
        </Section>

        <Approvals task={task} canEdit={canEdit} />

        <Section title={t("tasks.comments.heading")}>
          <Comments task={task} canEdit={canEdit} />
        </Section>

        {/* 7. The foot: who made the task, and the ways to put it aside. */}
        <footer className="flex flex-col gap-3 border-t pt-4">
          <p className="text-sm text-muted-foreground">
            {t("tasks.createdBy", {
              name: task.creator?.name ?? t("common.deletedAccount"),
              date: date.format(new Date(task.createdAt)),
            })}
            {task.doneAt
              ? ` · ${t("tasks.doneAt", { date: date.format(new Date(task.doneAt)) })}`
              : ""}
          </p>
          <WatchersLine task={task} />
          <TaskHistory taskId={task.id} />
        </footer>
      </div>
    </div>
  );
}
