import { hasProjectRole, type TaskDetails } from "@hakerl/shared";
import {
  ArchiveIcon,
  DiamondIcon,
  ChevronRightIcon,
  FolderInputIcon,
  LayoutTemplateIcon,
  MergeIcon,
  MoreHorizontalIcon,
  StarIcon,
  SunIcon,
  TargetIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { DropdownMenu } from "radix-ui";
import { type KeyboardEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useBeforeUnload, useNavigate } from "react-router";

import { useAiStatus } from "@/ai/queries";
import { api } from "@/api/client";
import { MergePicker } from "@/ai/merge";
import { mergeable } from "@/ai/mergeable";
import { useMergeFlow } from "@/ai/use-merge-flow";
import { errorMessage } from "@/auth/error-message";
import { FocusTunnel } from "@/flows/focus-tunnel";
import { SavedHint } from "@/components/saved-hint";
import { Button } from "@/components/ui/button";
import { Popup } from "@/components/ui/popup";
import { useNotify } from "@/layout/shell-context";
import { useOfferUndo } from "@/layout/undo-context";
import { useSavedHint } from "@/lib/use-saved-hint";
import { cn } from "@/lib/utils";
import { SaveTemplateDialog } from "@/templates/save-template-dialog";
import type { useMyDayToggle } from "@/my-day/use-my-day-toggle";

import { shownValue, unarchiveTask, useBoard, useSaveTaskOnClose, useUpdateTask } from "./queries";
import { StarButton } from "./star-button";
import { WatchButton } from "./watch-button";
import { TaskProject } from "./task-project";
import { useCheck } from "./use-check";
import { Check } from "@/components/ui/checkbox";

type UpdateTask = ReturnType<typeof useUpdateTask>;

/**
 * The title of a task, edited in place (U1). It saves by itself: when the focus leaves the
 * field, with Enter, and when the view is closed while the field is still in use. An empty
 * title is not saved. After a failure the stored title is back and the message stands at the
 * field.
 */
function TitleField({ task }: { task: TaskDetails }) {
  const { t } = useTranslation();
  const update = useUpdateTask(task.id);
  const saveOnClose = useSaveTaskOnClose();
  const notify = useNotify();
  const saved = useSavedHint();
  // What is typed and not stored yet; without it the field shows the stored title.
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const problemId = useId();
  const text = draft ?? task.title;
  // Field and its unseen twin share these, so that both break their lines alike.
  const shape =
    "col-start-1 row-start-1 min-w-0 rounded-md border px-2 py-2 font-heading text-xl font-semibold break-words whitespace-pre-wrap";

  const save = () => {
    if (draft === null) return;
    const next = draft.trim();
    if (next === task.title) {
      setDraft(null);
      return;
    }
    if (!next) {
      setDraft(null);
      setProblem(t("tasks.titleEmpty"));
      return;
    }
    setProblem(null);
    const sent = draft;
    update.mutate(
      { id: task.id, changes: { title: next } },
      {
        onSuccess: saved.flash,
        onError: (error) => {
          setProblem(errorMessage(t, error));
        },
        // From here on the field follows what is stored, unless something new was typed.
        onSettled: () => {
          setDraft((current) => (current === sent ? null : current));
        },
      },
    );
  };
  /** The title to send for what is typed; null when there is nothing to save. */
  const unsaved = (): string | null => {
    const next = draft?.trim();
    return next && next !== task.title ? next : null;
  };
  // Closing the view (Escape) takes the field away without the focus leaving it first: what
  // is typed is saved then. The field cannot say any more that this failed, so the page does.
  const closing = useRef<() => void>(() => undefined);
  useEffect(() => {
    closing.current = () => {
      const next = unsaved();
      if (next === null) return;
      saveOnClose(task.id, { title: next }, (error) => {
        notify(t("tasks.notSaved.title", { title: task.title, reason: errorMessage(t, error) }));
      });
    };
  });
  useEffect(
    () => () => {
      closing.current();
    },
    [],
  );
  // Reloading or closing the tab runs no such step: the browser asks first.
  const dirty = unsaved() !== null;
  useBeforeUnload(
    useCallback(
      (event) => {
        if (dirty) event.preventDefault();
      },
      [dirty],
    ),
  );

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      // A title is one line: Enter saves.
      event.preventDefault();
      save();
    }
  };

  return (
    <div className="flex flex-col">
      {/*
        The field is as high as its text, so a long title is shown in full: an unseen twin
        with the same text lies in the same cell and gives the cell its height.
      */}
      <div className="grid">
        <span aria-hidden="true" className={cn(shape, "invisible border-transparent")}>
          {text}{" "}
        </span>
        <textarea
          rows={1}
          aria-label={t("tasks.taskTitle")}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? problemId : undefined}
          autoComplete="off"
          maxLength={300}
          className={cn(
            shape,
            "resize-none overflow-hidden border-transparent bg-transparent text-foreground",
            "hover:border-input focus:border-input focus:bg-card",
            // Done: struck through and quieter, next to the checked box (not colour alone).
            task.done && draft === null && "text-muted-foreground line-through",
          )}
          value={text}
          onChange={(event) => {
            setDraft(event.target.value.replace(/\s*\n\s*/g, " "));
          }}
          onBlur={save}
          onKeyDown={onKeyDown}
        />
      </div>
      <div className="flex min-h-5 flex-wrap items-center gap-x-3 px-2">
        <SavedHint shown={saved.shown} />
        {problem ? (
          <p id={problemId} role="alert" className="text-sm font-medium text-destructive">
            {problem}
          </p>
        ) : null}
      </div>
    </div>
  );
}

type MyDay = ReturnType<typeof useMyDayToggle>;

interface TaskTopProps {
  task: TaskDetails;
  canEdit: boolean;
  /** The mutation of the view; the star and "Archivieren" use it. */
  update: UpdateTask;
  myDay: MyDay;
  /** Set in the panel: the button that closes it. */
  onClose?: (() => void) | undefined;
  /** Puts the task into the trash; the notice after it offers the way back (V52). */
  onTrash: () => void;
}

const MENU_ITEM =
  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-3 font-medium select-none focus-visible:-outline-offset-2 data-highlighted:bg-well";

/**
 * The top line of the task view (V32). On the left the place of the task, e.g.
 * "Kunden-Onboarding › Offen"; a click on it moves the task. On the right "Mein Tag", the
 * star, the menu of the task and, in the panel, the button to close.
 */
export function TaskTop({ task, canEdit, update, myDay, onClose, onTrash }: TaskTopProps) {
  const { t } = useTranslation();
  const [moving, setMoving] = useState(false);
  // The focus tunnel for this one task (B12), opened from the menu.
  const [focusing, setFocusing] = useState(false);
  // "Zusammenführen mit …" (K14): first the search for the second task, then the preview.
  // This task stays; the chosen one goes into it.
  const [pickingMerge, setPickingMerge] = useState(false);
  // "Als Vorlage speichern" (E1).
  const [keeping, setKeeping] = useState(false);
  const merge = useMergeFlow();
  const navigate = useNavigate();
  const notify = useNotify();
  const notifyFailure = (error: unknown) => {
    notify(errorMessage(t, error));
  };
  // The trash, moving and the archive belong to the task's own project (A17): somebody who
  // edits the task only through a further project does not get them.
  const ownsHome =
    canEdit && (task.homeRole === undefined || hasProjectRole(task.homeRole, "EDIT"));
  const ai = useAiStatus(task.projectId, canEdit).data;
  const canMerge = canEdit && ai?.available === true && mergeable(task);
  const menuButton = useRef<HTMLButtonElement>(null);
  const offerUndo = useOfferUndo();
  const queryClient = useQueryClient();
  // True while the popup of the place takes the keyboard after the menu closed.
  const handedOn = useRef(false);
  // The column is named where there are several: on a board. The task itself does not carry
  // the columns of its project; the board does, and is usually loaded already.
  const columns = useBoard(task.projectId).data?.columns ?? [];
  const column =
    columns.length > 1 ? columns.find((entry) => entry.id === task.columnId) : undefined;
  const place = (
    <>
      {/* Read out as "Projekt: Kunden-Onboarding Offen". */}
      <span className="sr-only">{t("tasks.move.heading")}:</span>{" "}
      <span className="truncate" title={task.projectName}>
        {task.projectName}
      </span>
      {column ? (
        <>
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />{" "}
          <span className="truncate" title={column.name}>
            {column.name}
          </span>
        </>
      ) : null}
    </>
  );
  const placeLook =
    "inline-flex h-control max-w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground";
  return (
    <div className="flex items-center gap-0.5">
      <div className="-ml-2 flex min-w-0 flex-1">
        {ownsHome ? (
          <Popup
            open={moving}
            onOpenChange={setMoving}
            label={t("tasks.move.heading")}
            className="gap-3 [--popup-pad:0.75rem] md:w-96"
            // The keyboard starts at the choice of the project, not at the link above it.
            onOpenAutoFocus={(event) => {
              const popup = event.currentTarget as HTMLElement | null;
              const choice = popup?.querySelector<HTMLElement>("[data-move-project]");
              if (!choice) return;
              event.preventDefault();
              choice.focus();
            }}
            trigger={
              <button
                type="button"
                data-task-place
                aria-haspopup="dialog"
                aria-expanded={moving}
                className={cn(
                  placeLook,
                  "relative transition-colors duration-(--dur-state) before:absolute before:inset-x-0 before:-inset-y-1 hover:bg-well hover:text-foreground aria-expanded:bg-well aria-expanded:text-foreground",
                )}
              >
                {place}
              </button>
            }
          >
            <TaskProject
              task={task}
              // Moved: the popup closes, and the place in the top line names the new project.
              onMoved={() => {
                setMoving(false);
              }}
            />
          </Popup>
        ) : (
          // Who cannot move the task still gets to its project from here.
          <Link
            to={`/projects/${task.projectId}`}
            data-task-place
            className={cn(
              placeLook,
              "relative transition-colors duration-(--dur-state) before:absolute before:inset-x-0 before:-inset-y-1 hover:bg-well hover:text-foreground",
            )}
          >
            {place}
          </Link>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {myDay.available ? (
          <Button
            type="button"
            variant="plain"
            tone={myDay.planned ? "accent" : "quiet"}
            aria-pressed={myDay.planned}
            aria-label={t(myDay.planned ? "myDay.onList" : "myDay.addTask")}
            title={t(myDay.planned ? "myDay.onList" : "myDay.addTask")}
            aria-disabled={myDay.pending || undefined}
            onClick={() => {
              if (!myDay.pending) myDay.toggle();
            }}
          >
            {/* On the list: the sun is filled, as the star is (not colour alone). */}
            <SunIcon aria-hidden="true" fill={myDay.planned ? "currentColor" : "none"} />
            <span className="hidden @lg:inline">{t("myDay.short")}</span>
          </Button>
        ) : null}
        {canEdit ? (
          <StarButton
            title={task.title}
            // It answers at once (V50); the server follows.
            starred={shownValue(update, task, "starred")}
            disabled={update.isPending}
            onToggle={(starred) => {
              update.mutate({ id: task.id, changes: { starred } });
            }}
          />
        ) : task.starred ? (
          // Readers see the star but cannot change it.
          <span className="flex size-11 shrink-0 items-center justify-center text-primary">
            <StarIcon aria-hidden="true" className="size-5" fill="currentColor" />
            <span className="sr-only">{t("tasks.star.starred")}</span>
          </span>
        ) : null}
        <WatchButton task={task} />
        {canEdit ? (
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger asChild>
              <Button
                ref={menuButton}
                type="button"
                variant="icon"
                data-task-menu
                aria-label={t("tasks.menu")}
              >
                <MoreHorizontalIcon aria-hidden="true" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                onCloseAutoFocus={(event) => {
                  if (!handedOn.current) return;
                  handedOn.current = false;
                  event.preventDefault();
                }}
                className="z-[60] flex min-w-56 flex-col rounded-lg border bg-card p-1.5 text-foreground shadow-float"
              >
                {task.done ? null : (
                  <DropdownMenu.Item
                    className={MENU_ITEM}
                    onSelect={() => {
                      handedOn.current = true;
                      setFocusing(true);
                    }}
                  >
                    <TargetIcon aria-hidden="true" className="size-4.5" />
                    {t("focus.fromMenu")}
                  </DropdownMenu.Item>
                )}
                <DropdownMenu.Item
                  className={MENU_ITEM}
                  onSelect={() => {
                    handedOn.current = true;
                    setMoving(true);
                  }}
                >
                  <FolderInputIcon aria-hidden="true" className="size-4.5" />
                  {t("tasks.move.submit")}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={MENU_ITEM}
                  onSelect={() => {
                    handedOn.current = true;
                    setKeeping(true);
                  }}
                >
                  <LayoutTemplateIcon aria-hidden="true" className="size-4.5" />
                  {t("templateKit.fromMenu")}
                </DropdownMenu.Item>
                {canMerge ? (
                  <DropdownMenu.Item
                    className={MENU_ITEM}
                    onSelect={() => {
                      handedOn.current = true;
                      setPickingMerge(true);
                    }}
                  >
                    <MergeIcon aria-hidden="true" className="size-4.5" />
                    {t("merge.fromMenu")}
                  </DropdownMenu.Item>
                ) : null}
                <DropdownMenu.Item
                  className={MENU_ITEM}
                  disabled={update.isPending}
                  onSelect={() => {
                    // A milestone has no start: the server takes it away (C14).
                    update.mutate({ id: task.id, changes: { milestone: !task.milestone } });
                  }}
                >
                  <DiamondIcon aria-hidden="true" className="size-4.5" />
                  {t(task.milestone ? "tasks.milestone.unmark" : "tasks.milestone.mark")}
                </DropdownMenu.Item>
                {ownsHome && task.done && !task.archivedAt ? (
                  <DropdownMenu.Item
                    className={MENU_ITEM}
                    disabled={update.isPending}
                    onSelect={() => {
                      // A notice with "Rückgängig" follows (G5); the archive of the project
                      // keeps the task anyway.
                      update
                        .mutateAsync({ id: task.id, changes: { archived: true } })
                        .then(() => {
                          offerUndo({
                            text: t("tasks.archive.archived", { title: task.title }),
                            undo: () => unarchiveTask(queryClient, task.id),
                          });
                        })
                        // The error stands at the task: the mutation shows it.
                        .catch(() => undefined);
                    }}
                  >
                    <ArchiveIcon aria-hidden="true" className="size-4.5" />
                    {t("tasks.archive.archive")}
                  </DropdownMenu.Item>
                ) : null}
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                {ownsHome ? (
                  <DropdownMenu.Item
                    className={cn(MENU_ITEM, "text-destructive")}
                    onSelect={() => {
                      handedOn.current = true;
                      onTrash();
                    }}
                  >
                    <Trash2Icon aria-hidden="true" className="size-4.5" />
                    {t("tasks.trash")}
                  </DropdownMenu.Item>
                ) : task.homeRole === null ? (
                  // Seen only through a further project: out of this one, not into the trash.
                  <DropdownMenu.Item
                    className={cn(MENU_ITEM, "text-destructive")}
                    onSelect={() => {
                      void api<undefined>(`/tasks/${task.id}/projects/${task.projectId}`, {
                        method: "DELETE",
                      }).then(async () => {
                        await queryClient.invalidateQueries({ queryKey: ["board"] });
                        await queryClient.invalidateQueries({ queryKey: ["views"] });
                        if (onClose) onClose();
                        else void navigate(`/projects/${task.projectId}`);
                      }, notifyFailure);
                    }}
                  >
                    <XIcon aria-hidden="true" className="size-4.5" />
                    {t("tasks.alsoIn.removeHere")}
                  </DropdownMenu.Item>
                ) : null}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        ) : null}
        {pickingMerge ? (
          <MergePicker
            task={task}
            onClose={() => {
              setPickingMerge(false);
            }}
            onPick={(sourceId) => {
              setPickingMerge(false);
              merge.start(task.id, sourceId, () => menuButton.current);
            }}
            returnFocus={() => menuButton.current}
          />
        ) : null}
        {merge.dialog}
        <SaveTemplateDialog
          kind="task"
          sourceId={task.id}
          defaultName={task.title}
          open={keeping}
          onOpenChange={setKeeping}
          returnFocus={() => menuButton.current}
        />
        {focusing ? (
          <FocusTunnel
            open
            onOpenChange={(open) => {
              if (!open) setFocusing(false);
            }}
            tasks={[task]}
            returnFocus={() => {
              menuButton.current?.focus();
            }}
          />
        ) : null}
        {onClose ? (
          <Button
            type="button"
            variant="icon"
            aria-label={t("tasks.panel.close")}
            onClick={onClose}
          >
            <XIcon aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}

interface TaskHeadProps {
  task: TaskDetails;
  canEdit: boolean;
  /** The mutation of the view; the round check uses it. */
  update: UpdateTask;
}

/** The head of the task view (U1): the round check "Erledigt" and the title next to it. */
export function TaskHead({ task, canEdit, update }: TaskHeadProps) {
  const { t } = useTranslation();
  // A tick offers "Rückgängig" (V52).
  const check = useCheck(update);
  return (
    <div className="flex items-start gap-1">
      <Check
        className="m-3 ml-0"
        title={t("tasks.done")}
        aria-label={t("tasks.done")}
        // It answers at once (V50); the server follows.
        checked={shownValue(update, task, "done")}
        // Readers cannot act at all. While a change is on its way the box stays usable for
        // the keyboard and only waits: switched off, it would drop the focus.
        disabled={!canEdit}
        aria-disabled={update.isPending || undefined}
        onChange={(event) => {
          check(task, event.target.checked);
        }}
      />
      <div className="min-w-0 flex-1">
        {canEdit ? (
          <TitleField task={task} />
        ) : (
          // Readers have no field; the title is plain text and wraps.
          <p
            className={cn(
              "px-2 py-2 font-heading text-xl font-semibold break-words",
              task.done && "text-muted-foreground line-through",
            )}
          >
            {task.title}
          </p>
        )}
      </div>
    </div>
  );
}
