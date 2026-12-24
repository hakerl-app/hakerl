import { addDays, dueDay, type TaskSummary } from "@hakerl/shared";
import {
  CalendarCheckIcon,
  CalendarPlusIcon,
  MessageSquareIcon,
  PaperclipIcon,
  RepeatIcon,
  SlidersHorizontalIcon,
  StarIcon,
} from "lucide-react";
import { memo, type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { timeOf } from "@/board/calendar-grid";
import { Avatar } from "@/components/avatar";
import { FormError } from "@/components/form-error";
import { useToday } from "@/lib/use-today";
import { cn } from "@/lib/utils";
import { UnsentLabel } from "@/offline/unsent-label";
import { useUnsent } from "@/offline/use-offline";

import { AlsoInSign } from "./also-in-sign";
import { ApprovalLabel } from "./approval-label";
import { DeadlineLabel } from "./deadline-label";
import { DueLabel } from "./due-label";
import { LabelChip } from "./label-chip";
import { WaitingHint } from "@/board/waiting";
import { useWaitingFor } from "@/board/waiting-count";
import { MilestoneMark } from "./milestone-mark";
import { TaskProgress } from "./progress";
import { shownValue, useUpdateTask } from "./queries";
import { dueChanges } from "./due-changes";
import { QuickEditButton, QuickEditSheet } from "./quick-edit";
import { type StillProps, staysSame } from "./still";
import { StarButton } from "./star-button";
import { TaskLink } from "./task-link";
import { type RowEntry, RowActions, type RowMove } from "./row-actions";
import type { RowContext } from "./row-context";
import { useSwipeLeft } from "./use-swipe-left";
import { useCheck } from "./use-check";
import { Check } from "@/components/ui/checkbox";
import { SelectBox } from "@/selection/selection";

/** True when a row has anything to show besides box, title and star. */
function hasDetails(task: TaskSummary): boolean {
  return (
    task.subtaskCount > 0 ||
    task.attachmentCount > 0 ||
    task.commentCount > 0 ||
    (task.alsoIn?.length ?? 0) > 0 ||
    task.priority !== "NONE" ||
    task.dueDate !== null ||
    (Boolean(task.deadline) && !task.done) ||
    (Boolean(task.approval) && !task.done) ||
    task.recurring ||
    task.progressSet === true ||
    task.assignees.length > 0
  );
}

type UpdateTask = ReturnType<typeof useUpdateTask>;

interface TaskRowBodyProps<T extends TaskSummary> {
  task: T;
  /** Whether the user may check off and star this task. */
  editable: boolean;
  /** A second line under the title: the project a task comes from, with its colour (C15). */
  context?: ((task: T) => RowContext) | undefined;
  /** The mutation shared by all rows of a list, so that one failure message serves them all. */
  update: UpdateTask;
  /** One more control at the end of the row, e.g. "Verschieben" in the inbox (U3). */
  action?: ((task: T) => ReactNode) | undefined;
  /**
   * A row on a phone or under a finger (V54): the check on the left, the menu "…" on the
   * right, and the title in up to two lines. The star and `menu` stand in that menu.
   */
  compact?: boolean;
  /** What else the menu of a compact row holds: the action of the row, moving it, and so on. */
  menu?: ((task: T) => RowMenuExtras) | undefined;
  /**
   * The star of the row is set or taken off: instead of the plain change, e.g. in the matrix
   * (B10), where the star moves the task into another field and a notice says so.
   */
  onStar?: ((task: T, starred: boolean) => void) | undefined;
}

/** More of the menu of a compact row (V54). */
export interface RowMenuExtras {
  readonly entries?: readonly RowEntry[];
  readonly move?: RowMove | undefined;
}

/**
 * The project of a task in a row across projects: a round dot in its colour (C15), like the
 * dot of a label, and its name. Without a colour, the name alone.
 */
function RowContextLine({ context }: { context: RowContext }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-sm font-normal text-muted-foreground no-underline">
      {context.color ? (
        <span
          aria-hidden="true"
          data-project-dot={context.color}
          className={cn("size-1.75 shrink-0 rounded-full", `bg-label-${context.color}-foreground`)}
        />
      ) : null}
      <span className="min-w-0 name-wrap">{context.text}</span>
    </span>
  );
}

/**
 * What stands in the row of a task: box, title, details, star (design guide "Liste"). The
 * parent must be a wrapping flex row inside a container (`@container`).
 */
export function TaskRowBody<T extends TaskSummary>({
  task,
  editable,
  context,
  update,
  action,
  compact = false,
  menu,
  onStar,
}: TaskRowBodyProps<T>) {
  const { t } = useTranslation();
  const waiting = useWaitingFor(task.id);
  const unsent = useUnsent(task.id);
  // Box and star answer at once (V50); the server follows. A tick offers "Rückgängig" (V52).
  const done = shownValue(update, task, "done");
  const check = useCheck(update);
  const starred = shownValue(update, task, "starred");
  const [menuOpen, setMenuOpen] = useState(false);
  const user = useUser();
  const today = useToday();
  // "Schnell ändern" (V68), as a sheet from the menu of a compact row.
  const [quickOpen, setQuickOpen] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const due = dueDay(task, user.timezone);
  /** "Heute fällig" and "Morgen fällig" in the menu: one tap, and the time of day stays. */
  const dueEntry = (label: string, icon: RowEntry["icon"], date: string): RowEntry[] =>
    task.done || due === date
      ? []
      : [
          {
            label,
            icon,
            disabled: update.isPending,
            onSelect: () => {
              const time = timeOf(task, user.timezone);
              update.mutate({
                id: task.id,
                changes: dueChanges(task, { date, time }, user.timezone),
              });
            },
          },
        ];
  const swipe = useSwipeLeft(() => {
    setMenuOpen(true);
  });
  const extras = compact && menu ? menu(task) : {};
  const entries: RowEntry[] = [
    ...(editable
      ? [
          ...dueEntry(t("quickEdit.dueToday"), CalendarCheckIcon, today),
          ...dueEntry(t("quickEdit.dueTomorrow"), CalendarPlusIcon, addDays(today, 1)),
          {
            label: t("quickEdit.button"),
            icon: SlidersHorizontalIcon,
            onSelect: () => {
              setQuickOpen(true);
            },
          },
          {
            label: t(starred ? "tasks.star.unmark" : "tasks.star.mark"),
            icon: StarIcon,
            disabled: update.isPending,
            onSelect: () => {
              if (onStar) onStar(task, !starred);
              else update.mutate({ id: task.id, changes: { starred: !starred } });
            },
          },
        ]
      : []),
    ...(extras.entries ?? []),
  ];
  return (
    // "contents": the parts stand in the row of the parent; the box only hears a swipe.
    <div ref={row} className="contents" {...(compact ? swipe : {})}>
      <Check
        className="m-3"
        aria-label={t("tasks.doneLabel", { title: task.title })}
        checked={done}
        // Readers cannot act at all. While a change is on its way the box stays usable for
        // the keyboard and only waits: switched off, it would drop the focus.
        disabled={!editable}
        aria-disabled={update.isPending || undefined}
        onChange={(event) => {
          check(task, event.target.checked);
        }}
      />
      <TaskLink
        taskId={task.id}
        className={cn(
          "flex min-h-11 min-w-0 flex-1 items-center rounded-md font-medium",
          // Done: struck through and quieter, plus the checked box (not colour alone).
          done && "text-muted-foreground line-through",
        )}
      >
        <span className="flex min-w-0 flex-col gap-0.5 py-1.5">
          {task.labels.length > 0 ? (
            <span className="flex flex-wrap gap-1 no-underline">
              {task.labels.map((label) => (
                <LabelChip key={label.id} label={label} />
              ))}
            </span>
          ) : null}
          {/* The title has two lines before it is shortened (V54, V65). */}
          <span className="name-wrap">
            {task.milestone ? <MilestoneMark /> : null}
            {task.title}
          </span>
          {context ? <RowContextLine context={context(task)} /> : null}
        </span>
      </TaskLink>
      {/*
          Narrow list (phone): box, title and star in one line, the details below the title
          (design guide "Handy"). Wide list: everything in one line.
        */}
      <span
        className={cn(
          "order-last flex basis-full flex-wrap items-center gap-x-2 gap-y-1 pb-2 pl-13",
          "@2xl:order-none @2xl:basis-auto @2xl:pb-0 @2xl:pl-0",
          hasDetails(task) || waiting > 0 || unsent ? null : "hidden",
        )}
      >
        <TaskProgress task={task} />
        <WaitingHint count={waiting} />
        {task.attachmentCount > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            <PaperclipIcon aria-hidden="true" className="size-3.5" />
            <span aria-hidden="true">{task.attachmentCount}</span>
            <span className="sr-only">
              {t("tasks.attachments.count", { count: task.attachmentCount })}
            </span>
          </span>
        ) : null}
        {task.commentCount > 0 ? (
          <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            <MessageSquareIcon aria-hidden="true" className="size-3.5" />
            <span aria-hidden="true">{task.commentCount}</span>
            <span className="sr-only">
              {t("tasks.comments.count", { count: task.commentCount })}
            </span>
          </span>
        ) : null}
        <AlsoInSign task={task} className="shrink-0 text-xs text-muted-foreground" />
        {task.priority === "NONE" ? null : (
          <span className="shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold">
            <span className="sr-only">{t("tasks.priority.label")}: </span>
            {t(`tasks.priority.${task.priority}`)}
          </span>
        )}
        <DueLabel task={task} className="shrink-0 text-xs" />
        <DeadlineLabel task={task} className="shrink-0 text-xs" />
        <ApprovalLabel task={task} className="shrink-0 text-xs" />
        <UnsentLabel taskId={task.id} className="shrink-0" />
        {task.recurring ? (
          <span className="inline-flex shrink-0 items-center text-muted-foreground">
            <RepeatIcon aria-hidden="true" className="size-3.5" />
            <span className="sr-only">{t("tasks.recurrence.repeats")}</span>
          </span>
        ) : null}
        <span className="flex shrink-0 -space-x-1">
          {task.assignees.map((person) => (
            <Avatar key={person.id} name={person.name} initials={person.initials} />
          ))}
        </span>
      </span>
      {compact ? (
        <>
          {/* A star that is set stays in sight; to change it, the menu. */}
          {starred ? (
            <span className="flex size-11 shrink-0 items-center justify-center text-primary">
              <StarIcon aria-hidden="true" className="size-5" fill="currentColor" />
              <span className="sr-only">{t("tasks.star.starred")}</span>
            </span>
          ) : null}
          <RowActions
            title={task.title}
            entries={entries}
            move={editable ? extras.move : undefined}
            open={menuOpen}
            onOpenChange={setMenuOpen}
          />
          {quickOpen ? (
            <QuickEditSheet
              task={task}
              onClose={() => {
                setQuickOpen(false);
              }}
              returnFocus={() =>
                row.current
                  ?.closest("[data-task-row]")
                  ?.querySelector<HTMLElement>("[data-row-menu]") ?? null
              }
            />
          ) : null}
        </>
      ) : (
        <>
          {editable ? <QuickEditButton task={task} /> : null}
          {editable ? (
            <StarButton
              title={task.title}
              starred={starred}
              disabled={update.isPending}
              onToggle={(starred) => {
                if (onStar) onStar(task, starred);
                else update.mutate({ id: task.id, changes: { starred } });
              }}
            />
          ) : task.starred ? (
            // Readers see the star but cannot change it.
            <span className="flex size-11 shrink-0 items-center justify-center text-primary">
              <StarIcon aria-hidden="true" className="size-5" fill="currentColor" />
              <span className="sr-only">{t("tasks.star.starred")}</span>
            </span>
          ) : null}
          {editable ? action?.(task) : null}
        </>
      )}
    </div>
  );
}

/**
 * The content of a row in a wide window, drawn again only when something changed in it. A
 * compact row has a menu that depends on its place in the list: it is always drawn.
 */
export const StillTaskRowBody = memo(
  function StillTaskRowBody({
    minute: _,
    ...props
  }: TaskRowBodyProps<TaskSummary> & Pick<StillProps, "minute">) {
    return <TaskRowBody {...props} />;
  },
  (before, after) =>
    !before.compact &&
    !after.compact &&
    before.editable === after.editable &&
    before.action === after.action &&
    before.context === after.context &&
    before.onStar === after.onStar &&
    staysSame(before, after),
);

interface TaskRowsProps<T extends TaskSummary> {
  tasks: readonly T[];
  /** Whether the user may check off and star this task. */
  canEdit: (task: T) => boolean;
  /** A second line under the title: the project a task comes from, with its colour (C15). */
  context?: (task: T) => RowContext;
  /** Rows on a phone or under a finger (V54): the star and `menu` stand in one menu. */
  compact?: boolean;
  menu?: ((task: T) => RowMenuExtras) | undefined;
  /** One more control at the end of a wide row, for tasks the user may change. */
  action?: ((task: T) => ReactNode) | undefined;
  /** See TaskRowBodyProps.onStar. */
  onStar?: ((task: T, starred: boolean) => void) | undefined;
}

/**
 * Tasks as rows. Used by the list of a project and by the views across projects. Checking off
 * and starring happen right here; a failure is shown above the rows.
 */
export function TaskRows<T extends TaskSummary>({
  tasks,
  canEdit,
  context,
  compact = false,
  menu,
  action,
  onStar,
}: TaskRowsProps<T>) {
  const { t } = useTranslation();
  const update = useUpdateTask();
  return (
    <>
      <FormError message={update.error ? errorMessage(t, update.error) : null} />
      {/* The list is a container: rows lay themselves out by its width, not the window's. */}
      <ul className="@container flex flex-col">
        {tasks.map((task) => (
          <li
            key={task.id}
            data-task-row={task.id}
            className="flex flex-wrap items-center gap-x-2 border-b"
          >
            {/* While choosing (G4): the box in front, for tasks the user may change. */}
            {canEdit(task) ? <SelectBox id={task.id} title={task.title} /> : null}
            <TaskRowBody
              task={task}
              editable={canEdit(task)}
              context={context}
              update={update}
              compact={compact}
              menu={menu}
              action={action}
              onStar={onStar}
            />
          </li>
        ))}
      </ul>
    </>
  );
}
