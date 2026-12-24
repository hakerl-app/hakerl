import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { planState, type TaskSummary } from "@hakerl/shared";
import {
  CheckIcon,
  FlagIcon,
  GripVerticalIcon,
  MessageSquareIcon,
  PaperclipIcon,
  RepeatIcon,
  StarIcon,
} from "lucide-react";
import { memo, use, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import { useUser } from "@/auth/user-context";
import { Avatar } from "@/components/avatar";
import { useEffects } from "@/effects/use-effects";
import { useTilt } from "@/effects/use-tilt";
import { cn } from "@/lib/utils";
import { UnsentLabel } from "@/offline/unsent-label";
import { ApprovalLabel } from "@/tasks/approval-label";
import { DeadlineLabel } from "@/tasks/deadline-label";
import { DueLabel } from "@/tasks/due-label";
import { shownValue, type useUpdateTask } from "@/tasks/queries";
import { LabelChip } from "@/tasks/label-chip";
import { QuickEditButton } from "@/tasks/quick-edit";
import { TaskLink } from "@/tasks/task-link";
import { AlsoInSign } from "@/tasks/also-in-sign";
import { MilestoneMark } from "@/tasks/milestone-mark";
import { TaskProgress } from "@/tasks/progress";
import { minuteNow, type StillProps, staysSame } from "@/tasks/still";
import { Check } from "@/components/ui/checkbox";
import { useCheck } from "@/tasks/use-check";

import { WaitingHint } from "./waiting";
import { useWaitingFor } from "./waiting-count";
import { MergeGlowContext } from "./merge-glow";

type UpdateTask = ReturnType<typeof useUpdateTask>;

/**
 * What a card shows of its task (C4, design guide "Karte"): label chips, the title, and a
 * footer with due date, checklist progress, counters for files and comments, and the people.
 */
export function CardBody({
  task,
  canCheck,
  update,
}: {
  task: TaskSummary;
  /** Whether the user may check the task off; readers see the box but cannot change it. */
  canCheck: boolean;
  /** The mutation shared by all cards of a board, so that one failure message serves them all. */
  update: UpdateTask;
}) {
  const { t } = useTranslation();
  // The check answers at once (V50); the server follows. A tick offers "Rückgängig" (V52).
  const done = shownValue(update, task, "done");
  const check = useCheck(update);
  const waiting = useWaitingFor(task.id);
  const footer =
    waiting > 0 ||
    task.progressSet === true ||
    task.dueDate !== null ||
    Boolean(task.deadline) ||
    Boolean(task.approval) ||
    task.done ||
    task.subtaskCount > 0 ||
    task.attachmentCount > 0 ||
    task.commentCount > 0 ||
    (task.alsoIn?.length ?? 0) > 0 ||
    task.recurring ||
    task.starred ||
    task.priority !== "NONE" ||
    task.assignees.length > 0;
  return (
    <>
      {/* The round check to tick the task off (U2, V29) and, right of it, the title. */}
      <span className="flex items-start gap-2.5">
        {/*
          Its area of 44 px reaches into the padding of the card, so the check itself stands
          in line with the text. It lies above the link that covers the card.
        */}
        <Check
          className="relative z-10"
          aria-label={t("tasks.doneLabel", { title: task.title })}
          checked={done}
          // Readers cannot act at all. While a change is on its way the box stays usable
          // for the keyboard and only waits: switched off, it would drop the focus.
          disabled={!canCheck}
          aria-disabled={update.isPending || undefined}
          onChange={(event) => {
            check(task, event.target.checked);
          }}
        />
        <TaskLink
          taskId={task.id}
          className={cn(
            // The text keeps its place: its first line stands in line with the check, also
            // when the title has two lines. The area to hit reaches 12 px into the gaps
            // above and below, so one line is 44 px high.
            "-my-3 block min-w-0 flex-1 rounded-sm py-3 leading-5 font-medium break-words",
            // The link is the title, for the keyboard and for screen readers; its area is
            // the whole card, so a click anywhere on the card opens the task (U7).
            "after:absolute after:inset-0 after:rounded-lg",
            // Done: struck through and quieter, and said in words in the footer.
            done && "text-muted-foreground line-through",
            // "Schnell ändern" stands right of it.
            canCheck && "pr-7",
          )}
        >
          {task.milestone ? <MilestoneMark /> : null}
          {task.title}
        </TaskLink>
      </span>
      {/*
        One left edge (V29): labels and footer begin where the title begins, right of the
        check (20 px and the gap of 10 px).
      */}
      <UnsentLabel taskId={task.id} className="pl-7.5" />
      {task.labels.length > 0 || footer ? (
        <span className="flex flex-col gap-2 pl-7.5">
          {task.labels.length > 0 ? (
            <span data-card-labels className="flex flex-wrap gap-1.5">
              {task.labels.map((label) => (
                <LabelChip key={label.id} label={label} />
              ))}
            </span>
          ) : null}
          {footer ? <CardFooter task={task} /> : null}
        </span>
      ) : null}
    </>
  );
}

/**
 * The footer of a card: due date, priority, progress and the smaller signs, and at the right
 * inner edge the initials of the people (U13).
 */
function CardFooter({ task }: { task: TaskSummary }) {
  const { t } = useTranslation();
  const waiting = useWaitingFor(task.id);
  return (
    <span
      data-card-footer
      className="flex min-h-6 flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted-foreground"
    >
      {task.done ? (
        <span className="inline-flex items-center gap-1 font-medium">
          <CheckIcon aria-hidden="true" className="size-3.5" />
          {t("tasks.done")}
        </span>
      ) : (
        <>
          <DueLabel task={task} />
          <DeadlineLabel task={task} />
          <ApprovalLabel task={task} />
        </>
      )}
      {task.priority === "NONE" ? null : (
        // A sign and the word; not a colour alone.
        <span className="inline-flex items-center gap-1">
          <FlagIcon aria-hidden="true" className="size-3.5" />
          <span className="sr-only">{t("tasks.priority.label")}: </span>
          {t(`tasks.priority.${task.priority}`)}
        </span>
      )}
      <TaskProgress task={task} />
      <WaitingHint count={waiting} />
      {task.attachmentCount > 0 ? (
        <span className="inline-flex items-center gap-1">
          <PaperclipIcon aria-hidden="true" className="size-3.5" />
          <span aria-hidden="true">{task.attachmentCount}</span>
          <span className="sr-only">
            {t("tasks.attachments.count", { count: task.attachmentCount })}
          </span>
        </span>
      ) : null}
      {task.commentCount > 0 ? (
        <span className="inline-flex items-center gap-1">
          <MessageSquareIcon aria-hidden="true" className="size-3.5" />
          <span aria-hidden="true">{task.commentCount}</span>
          <span className="sr-only">{t("tasks.comments.count", { count: task.commentCount })}</span>
        </span>
      ) : null}
      <AlsoInSign task={task} />
      {task.recurring ? (
        <span className="inline-flex items-center">
          <RepeatIcon aria-hidden="true" className="size-3.5" />
          <span className="sr-only">{t("tasks.recurrence.repeats")}</span>
        </span>
      ) : null}
      {task.starred ? (
        <span className="inline-flex items-center text-primary">
          <StarIcon aria-hidden="true" className="size-3.5" fill="currentColor" />
          <span className="sr-only">{t("tasks.star.starred")}</span>
        </span>
      ) : null}
      <span className="ml-auto flex -space-x-1">
        {task.assignees.map((person) => (
          <Avatar key={person.id} name={person.name} initials={person.initials} />
        ))}
      </span>
    </span>
  );
}

/** The content of a card, drawn again only when something changed in it. */
const StillCardBody = memo(
  function StillCardBody({
    minute: _,
    ...props
  }: Parameters<typeof CardBody>[0] & Pick<StillProps, "minute">) {
    return <CardBody {...props} />;
  },
  (before, after) => before.canCheck === after.canCheck && staysSame(before, after),
);

interface CardProps {
  task: TaskSummary;
  /** Whether the user may move the card. */
  movable: boolean;
  /** Whether the user may check the task off. */
  canCheck: boolean;
  update: UpdateTask;
  /** The colour of the project (C15): a stripe of 4 px at the left edge. */
  color?: string | null | undefined;
}

/**
 * The cover of a card (C15, design guide "Titelbild"): the small copy across the whole width,
 * 128 px high. No words of its own: the title says what the card is about. The browser does not
 * drag the picture itself, so that dnd-kit moves the card; a picture that does not load goes.
 */
function CardCover({ id }: { id: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (broken === id) return null;
  return (
    <img
      src={`/api/attachments/${id}/cover`}
      alt=""
      draggable={false}
      loading="lazy"
      decoding="async"
      data-card-cover
      className="h-32 w-full rounded-md bg-well object-cover"
      onError={() => {
        setBroken(id);
      }}
    />
  );
}

/** One beat of the pulse in milliseconds: every card beats with the clock, all at once. */
const BEAT = 4000;

/**
 * Whether a card pulses (J6): overdue in the colour of danger, high in the accent colour. Only
 * with effects; the pulse replaces nothing, the words for due date and priority stay.
 */
function usePulse(task: TaskSummary): "danger" | "accent" | null {
  const { motion } = useEffects();
  const user = useUser();
  if (!motion || task.done) return null;
  if (planState(task, new Date(), user.timezone) === "overdue") return "danger";
  return task.priority === "HIGH" ? "accent" : null;
}

/** Where in its beat the pulse starts, so that all cards beat together. */
const beatNow = () => `-${String(Date.now() % BEAT)}ms`;

/**
 * A card on the board. With the mouse the whole card can be dragged, with a finger after a
 * long press. There is no handle to see (V27); the keyboard still has one: it shows in the
 * top right corner while it has the focus and moves the card with space, arrows, space. A
 * click anywhere opens the task: a drag only starts after a few pixels of movement, and the
 * click that some browsers send after a drag is swallowed (use-lane-drag).
 */
export function Card({ task, movable, canCheck, update, color }: CardProps) {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: task.id,
    disabled: !movable,
    attributes: { roleDescription: t("board.card") },
  });
  const pulse = usePulse(task);
  // Resting on another card, or another card resting on this one (K14).
  const merging = use(MergeGlowContext);
  const inMerge =
    merging !== null && (merging.sourceId === task.id || merging.targetId === task.id);
  const mergeTarget = merging?.targetId === task.id;
  // Where in the beat this card starts, once: a new delay on every render would let the
  // cards drift apart (J6).
  const [pulseDelay] = useState(beatNow);
  const { motion } = useEffects();
  // The card in the hand leans the way it is pulled and springs back (J6).
  const tilt = useTilt(isDragging, transform?.x ?? 0);
  const tiltRef = tilt.ref;
  // One ref for both, the same on every render: dnd-kit measures the card only once.
  const ref = useCallback(
    (element: HTMLLIElement | null) => {
      setNodeRef(element);
      tiltRef(element);
    },
    [setNodeRef, tiltRef],
  );
  return (
    <li
      ref={ref}
      // A calm pulse at the edge of a card that is high or overdue (J6).
      data-pulse={pulse ?? undefined}
      // Lets the board keep the keyboard focus on this card when it moves to another column.
      data-task-row={task.id}
      // A card of the board: in "Overdrive" it has an edge of glass in the dark (J7).
      data-card
      style={{
        transform: CSS.Translate.toString(transform),
        transition: [transition, tilt.transition].filter(Boolean).join(", ") || undefined,
        ...(pulse ? { "--pulse-delay": pulseDelay } : {}),
      }}
      {...(movable ? listeners : {})}
      className={cn(
        // "relative": the title link covers the card, and the handle sits in its corner.
        // A hairline and a very light shadow (design guide); under the mouse it lifts.
        "relative flex rounded-lg border bg-card p-3 shadow-card transition-shadow duration-(--dur-state) hover:shadow-lift",
        // The card in the hand is outlined, not only tinted. With effects it casts a soft
        // shadow in the accent colour, in "Overdrive" in its glow (J6, J7).
        isDragging && "z-10 outline-2 outline-primary",
        isDragging && motion && "shadow-ghost",
        inMerge && "outline-2 outline-primary",
        inMerge && motion && "shadow-ghost",
      )}
    >
      {color ? (
        // The colour of the project (C15), inside the hairline: the content does not move,
        // and the edge of glass of "Overdrive" stays outside (design guide "Projektfarbe").
        <span
          aria-hidden="true"
          data-card-stripe={color}
          className={cn(
            "pointer-events-none absolute inset-y-0 left-0 w-1 rounded-l-lg",
            `bg-label-${color}-foreground`,
          )}
        />
      ) : null}
      {mergeTarget ? (
        // Not the colour alone: the card below says what letting go does.
        <span
          data-merge-target
          className="pointer-events-none absolute -top-3 left-3 z-20 rounded-full bg-primary px-2 text-sm font-semibold text-primary-foreground"
        >
          {t("merge.onCard")}
        </span>
      ) : null}
      <article className="flex min-w-0 flex-1 flex-col gap-2" aria-label={task.title}>
        {task.cover ? <CardCover id={task.cover.id} /> : null}
        <StillCardBody task={task} canCheck={canCheck} update={update} minute={minuteNow()} />
      </article>
      {canCheck ? (
        // "Schnell ändern" (V68): always in sight; the title leaves room for it.
        <QuickEditButton task={task} className="absolute top-1 right-1 z-10 rounded-md bg-card" />
      ) : null}
      {movable ? (
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          data-drag-handle={task.id}
          aria-label={t("board.move", { title: task.title })}
          // For the keyboard only: unseen and out of the way of the mouse until it has the
          // focus, then in the corner above the title, on the colour of the card.
          className="pointer-events-none absolute top-0 right-10 z-10 flex size-11 touch-none items-center justify-center rounded-md bg-card text-muted-foreground opacity-0 focus-visible:opacity-100"
        >
          <GripVerticalIcon aria-hidden="true" className="size-4.5" />
        </button>
      ) : null}
    </li>
  );
}
