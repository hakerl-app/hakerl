import {
  DndContext,
  type DragEndEvent,
  type DragMoveEvent,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  dateInZone,
  type ExternalEvent,
  MINUTES_PER_DAY,
  type MyDayInfo,
  scheduleLength,
  type ScheduleTaskRequest,
  timeInZone,
  type ViewTask,
} from "@hakerl/shared";
import { CalendarIcon, CheckIcon, ClockIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { dragEnded, dragStarted } from "@/board/drag-registry";
import { FormError } from "@/components/form-error";
import { GroupHead } from "@/components/group-head";
import { Button } from "@/components/ui/button";
import { formatDuration } from "@/lib/duration";
import { swallowNextClick } from "@/lib/swallow-click";
import { cn } from "@/lib/utils";
import { TaskLink } from "@/tasks/task-link";

import { useExternalEvents, useScheduleTask } from "./queries";
import { ScheduleDialog } from "./schedule-dialog";
import {
  clock,
  HOUR_HEIGHT,
  nextFree,
  placeBlocks,
  type Span,
  startAt,
  topOf,
} from "./schedule-layout";

/** What stands in the day: a task with its time, or an appointment of another calendar (F8). */
type Block = Span & ({ task: ViewTask } | { event: ExternalEvent });

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const minuteOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** The minute of the day on the clocks of the user; it moves on by itself. */
function useMinuteNow(): number {
  const { timezone } = useUser();
  const [now, setNow] = useState(() => minuteOf(timeInZone(new Date(), timezone)));
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(minuteOf(timeInZone(new Date(), timezone)));
    }, 30_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [timezone]);
  return now;
}

/**
 * The schedule of "Mein Tag" (B14, spec 4.25): the tasks of today without a time on
 * the left, the hours of the day on the right. A task is laid on a time with the mouse or a
 * finger, or with its clock button, which opens the choice of start and length. Only the
 * list of today changes, never the task.
 */
export function Schedule({ info }: { info: MyDayInfo }) {
  const { t } = useTranslation();
  const user = useUser();
  const now = useMinuteNow();
  const change = useScheduleTask();
  // Without an answer the schedule stands without them: the tasks do not wait.
  const { data: external } = useExternalEvents();
  const untimedId = useId();
  const dayId = useId();
  const [editing, setEditing] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const day = useRef<HTMLDivElement | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  /** The task in the hand, and where it would come to stand. */
  const [held, setHeld] = useState<{ id: string; start: number | null } | null>(null);

  const timeOf = new Map(info.schedule.map((entry) => [entry.taskId, entry]));
  const taskOf = new Map(info.tasks.map((task) => [task.id, task]));
  const untimed = info.tasks.filter((task) => !task.done && !timeOf.has(task.id));
  const appointments = external?.day === info.day ? external.events : [];
  // Tasks and appointments share the day: what overlaps stands side by side.
  const blocks = placeBlocks<Block>([
    ...info.schedule.flatMap((entry) => {
      const task = taskOf.get(entry.taskId);
      return task ? [{ start: entry.start, minutes: entry.minutes, task }] : [];
    }),
    ...appointments.flatMap((event) =>
      event.start === null || event.minutes === null
        ? []
        : [{ start: event.start, minutes: event.minutes, event }],
    ),
  ]);
  const wholeDays = appointments.filter((event) => event.start === null);
  // A due time of today stands as a line: it is a limit, not a plan.
  const limits = info.tasks.flatMap((task) => {
    if (task.done || !task.dueAt) return [];
    const at = new Date(task.dueAt);
    return dateInZone(at, user.timezone) === info.day
      ? [{ id: task.id, title: task.title, at: minuteOf(timeInZone(at, user.timezone)) }]
      : [];
  });
  const lengthOf = (task: ViewTask) =>
    timeOf.get(task.id)?.minutes ?? scheduleLength(task.estimateMinutes);

  // The day opens an hour before now: what is over is out of sight, but there.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || !scroller.current) return;
    opened.current = true;
    scroller.current.scrollTop = topOf(Math.max(0, Math.floor(now / 60) * 60 - 60));
  }, [now]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
  );
  const startOf = ({ active, over }: DragMoveEvent | DragEndEvent): number | null => {
    const task = taskOf.get(String(active.id));
    const box = active.rect.current.translated;
    if (over?.id !== "day" || !task || !box || !day.current) return null;
    return startAt(box.top - day.current.getBoundingClientRect().top, lengthOf(task));
  };
  const store = (taskId: string, time: ScheduleTaskRequest | null, done?: () => void) => {
    change.mutate({ taskId, time }, { onSuccess: () => done?.() });
  };
  const onDragEnd = (event: DragEndEvent) => {
    const id = String(event.active.id);
    const task = taskOf.get(id);
    const before = timeOf.get(id);
    const start = startOf(event);
    if (task && start !== null && start !== before?.start) {
      store(id, { start, minutes: lengthOf(task) });
    } else if (event.over?.id === "untimed" && before) {
      store(id, null);
    }
  };

  const open = (task: ViewTask, button: HTMLElement) => {
    opener.current = button;
    change.reset();
    setEditing(task.id);
  };
  const close = () => {
    setEditing(null);
  };
  // The row of the task may be in the other half now: its clock is found by the task.
  const clockOf = (taskId: string) =>
    root.current?.querySelector<HTMLElement>(`[data-clock="${taskId}"]`) ?? opener.current;
  const edited = editing === null ? undefined : taskOf.get(editing);
  const heldTask = held ? taskOf.get(held.id) : undefined;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={({ active }) => {
        dragStarted("my-day");
        change.reset();
        setHeld({ id: String(active.id), start: null });
      }}
      onDragMove={(event) => {
        const start = startOf(event);
        setHeld((before) => (before && before.start !== start ? { ...before, start } : before));
      }}
      onDragEnd={(event) => {
        swallowNextClick();
        dragEnded("my-day");
        setHeld(null);
        onDragEnd(event);
      }}
      onDragCancel={() => {
        swallowNextClick();
        dragEnded("my-day");
        setHeld(null);
      }}
      accessibility={{ screenReaderInstructions: { draggable: t("schedule.dragHelp") } }}
    >
      <div ref={root} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <section aria-labelledby={untimedId} className="flex min-w-0 flex-col gap-1">
          <GroupHead id={untimedId} count={untimed.length}>
            {t("schedule.untimed")}
          </GroupHead>
          <p className="-mt-1 text-sm text-muted-foreground">{t("schedule.hint")}</p>
          <Untimed>
            {untimed.length === 0 ? (
              <p className="py-2 text-muted-foreground">
                {t(
                  info.tasks.some((task) => !task.done) ? "schedule.allTimed" : "empty.myDay.title",
                )}
              </p>
            ) : (
              <ul className="flex flex-col">
                {untimed.map((task) => (
                  <li key={task.id} className="border-b">
                    <Held id={task.id} className="flex items-center gap-2">
                      <TaskLink
                        taskId={task.id}
                        className="flex min-h-13 min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-md py-1.5 font-medium"
                      >
                        <span className="name-wrap">{task.title}</span>
                        <span className="name-wrap text-sm font-normal text-muted-foreground">
                          {[
                            task.projectName,
                            ...(task.estimateMinutes
                              ? [formatDuration(task.estimateMinutes, t)]
                              : []),
                          ].join(" · ")}
                        </span>
                      </TaskLink>
                      <ClockButton
                        task={task}
                        label={t("schedule.give", { title: task.title })}
                        onOpen={open}
                      />
                    </Held>
                  </li>
                ))}
              </ul>
            )}
          </Untimed>
        </section>

        <section aria-labelledby={dayId} className="flex min-w-0 flex-col gap-2">
          <GroupHead id={dayId} count={blocks.length}>
            {t("schedule.day")}
          </GroupHead>
          <FormError
            message={change.error && editing === null ? errorMessage(t, change.error) : null}
          />
          {wholeDays.length > 0 ? (
            <ul aria-label={t("schedule.allDay")} className="flex flex-wrap gap-2">
              {wholeDays.map((event) => (
                <li
                  key={`${event.calendarId} ${event.title}`}
                  className="flex max-w-full items-center gap-1.5 rounded-md border bg-card px-2.5 py-1.5"
                >
                  <CalendarIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span className="name-wrap min-w-0 font-medium">{event.title}</span>
                  <span className="shrink-0 text-sm text-muted-foreground">
                    {t("schedule.allDay")}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {external && external.failed.length > 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("schedule.failed", { names: external.failed.join(", ") })}
            </p>
          ) : null}
          <div
            ref={scroller}
            role="region"
            aria-label={t("schedule.hours")}
            // A surface that scrolls takes the focus, so that the arrow keys move it.
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="h-[min(70dvh,44rem)] overflow-y-auto rounded-lg border bg-card"
          >
            <Day dayRef={day}>
              {HOURS.map((hour) => (
                <div
                  key={hour}
                  aria-hidden="true"
                  className="absolute inset-x-0 border-t first:border-t-0"
                  style={{ top: topOf(hour * 60), height: HOUR_HEIGHT }}
                >
                  <span className="absolute top-1 left-2 text-sm text-muted-foreground tabular-nums">
                    {clock(hour * 60)}
                  </span>
                </div>
              ))}
              <ol aria-label={t("schedule.day")} className="absolute inset-y-0 right-2 left-15">
                {blocks.map((block) => (
                  <li
                    key={
                      "task" in block
                        ? block.task.id
                        : `${block.event.calendarId} ${block.event.title} ${String(block.start)}`
                    }
                    data-block={"task" in block ? block.task.id : "external"}
                    className="absolute p-px"
                    style={{
                      top: topOf(block.start),
                      height: topOf(Math.max(block.minutes, 30)),
                      left: `${(block.lane / block.lanes) * 100}%`,
                      width: `${100 / block.lanes}%`,
                    }}
                  >
                    {"task" in block ? (
                      <TaskBlock task={block.task} span={block} onOpen={open} />
                    ) : (
                      <EventBlock event={block.event} span={block} />
                    )}
                  </li>
                ))}
              </ol>
              {limits.map((limit) => (
                <p
                  key={limit.id}
                  className="pointer-events-none absolute right-2 left-15 z-1 border-t-2 border-dashed border-(--chart-overdue) text-right text-sm"
                  style={{ top: topOf(limit.at) }}
                >
                  <span className="inline-block max-w-full truncate rounded-sm bg-card px-1.5">
                    {t("schedule.due", { title: limit.title, time: clock(limit.at) })}
                  </span>
                </p>
              ))}
              <div
                aria-hidden="true"
                data-now
                className="pointer-events-none absolute right-0 left-13 z-1 h-0.5 bg-primary before:absolute before:-top-1 before:-left-1 before:size-2.5 before:rounded-full before:bg-primary"
                style={{ top: topOf(now) }}
              />
              {held?.start != null && heldTask ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2 left-15 z-2 rounded-md border-2 border-primary bg-card px-2.5 py-0.5 text-sm font-semibold tabular-nums"
                  style={{
                    top: topOf(held.start),
                    height: topOf(Math.max(lengthOf(heldTask), 30)),
                  }}
                >
                  {clock(held.start)}–{clock(held.start + lengthOf(heldTask))}
                </div>
              ) : null}
            </Day>
          </div>
        </section>
      </div>
      <DragOverlay dropAnimation={null}>
        {heldTask ? (
          <div className="truncate rounded-md border bg-card px-3 py-2.5 font-medium shadow-float">
            {heldTask.title}
          </div>
        ) : null}
      </DragOverlay>
      {edited ? (
        <ScheduleDialog
          key={edited.id}
          title={edited.title}
          time={
            timeOf.get(edited.id) ?? {
              start: nextFree(blocks, now, lengthOf(edited)),
              minutes: lengthOf(edited),
            }
          }
          planned={timeOf.has(edited.id)}
          pending={change.isPending}
          error={change.error ? errorMessage(t, change.error) : null}
          onSave={(time) => {
            store(edited.id, time, close);
          }}
          onClear={() => {
            store(edited.id, null, close);
          }}
          onClose={close}
          returnFocus={() => clockOf(edited.id)}
        />
      ) : null}
    </DndContext>
  );
}

/** A task at its time: opened with a click, moved by dragging, changed with its clock. */
function TaskBlock({
  task,
  span,
  onOpen,
}: {
  task: ViewTask;
  span: Span;
  onOpen: (task: ViewTask, button: HTMLElement) => void;
}) {
  const { t } = useTranslation();
  const from = clock(span.start);
  const to = clock(span.start + span.minutes);
  return (
    <Held
      id={task.id}
      className={cn(
        "flex h-full items-start gap-1 overflow-hidden rounded-md bg-secondary pl-2.5 text-secondary-foreground",
        task.done && "bg-well text-muted-foreground",
      )}
    >
      <TaskLink
        taskId={task.id}
        className="flex h-full min-h-10 min-w-0 flex-1 flex-col justify-center rounded-sm leading-tight font-medium"
      >
        <span className={cn("truncate", task.done && "line-through")} title={task.title}>
          {task.done ? <CheckIcon aria-hidden="true" className="mr-1 inline size-4" /> : null}
          {task.title}
          {task.done ? <span className="sr-only">{`, ${t("schedule.doneMark")}`}</span> : null}
        </span>
        <span className="truncate text-sm font-normal tabular-nums">
          {from}–{to}
        </span>
      </TaskLink>
      <ClockButton
        task={task}
        label={t("schedule.change", { title: task.title, from, to })}
        onOpen={onOpen}
      />
    </Held>
  );
}

/** An appointment of another calendar (F8): only to look at, outlined instead of filled. */
function EventBlock({ event, span }: { event: ExternalEvent; span: Span }) {
  const text = [
    `${clock(span.start)}–${clock(span.start + span.minutes)}`,
    ...(event.location ? [event.location] : []),
    event.calendar,
  ].join(" · ");
  return (
    <div className="flex h-full flex-col justify-center overflow-hidden rounded-md border bg-card px-2.5 leading-tight">
      <span className="flex min-w-0 items-center gap-1.5 font-medium" title={event.title}>
        <CalendarIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{event.title}</span>
      </span>
      <span className="truncate text-sm text-muted-foreground tabular-nums" title={text}>
        {text}
      </span>
    </div>
  );
}

/** The surface of the whole day, which takes a task on a time. */
function Day({
  dayRef,
  children,
}: {
  dayRef: { current: HTMLDivElement | null };
  children: ReactNode;
}) {
  const { setNodeRef } = useDroppable({ id: "day" });
  return (
    <div
      ref={(element) => {
        setNodeRef(element);
        dayRef.current = element;
      }}
      className="relative"
      style={{ height: topOf(MINUTES_PER_DAY) }}
    >
      {children}
    </div>
  );
}

/** The list of what has no time; a block dropped here loses its time. */
function Untimed({ children }: { children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: "untimed" });
  return (
    <div ref={setNodeRef} className={cn("min-h-15 rounded-md", isOver && "bg-well")}>
      {children}
    </div>
  );
}

/** What can be picked up: the whole row or block, its link and button stay what they are. */
function Held({ id, className, children }: { id: string; className: string; children: ReactNode }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      data-held={id}
      className={cn(className, "cursor-grab touch-manipulation", isDragging && "opacity-50")}
    >
      {children}
    </div>
  );
}

function ClockButton({
  task,
  label,
  onOpen,
}: {
  task: ViewTask;
  label: string;
  onOpen: (task: ViewTask, button: HTMLElement) => void;
}) {
  return (
    <Button
      type="button"
      variant="icon"
      data-clock={task.id}
      aria-label={label}
      aria-haspopup="dialog"
      className="shrink-0"
      onClick={(event) => {
        onOpen(task, event.currentTarget);
      }}
    >
      <ClockIcon aria-hidden="true" />
    </Button>
  );
}
