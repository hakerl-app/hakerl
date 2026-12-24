import {
  addDays,
  clampedDay,
  dateInZone,
  planState,
  isoWeekday,
  parseDay,
  shiftMonth,
  type TaskSummary,
} from "@hakerl/shared";
import {
  AlertCircleIcon,
  CalendarDaysIcon,
  CalendarRangeIcon,
  ChartGanttIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  HourglassIcon,
} from "lucide-react";
import {
  type Announcements,
  DndContext,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  type UniqueIdentifier,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";

import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { GroupHead } from "@/components/group-head";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/checkbox";
import { Popup } from "@/components/ui/popup";
import { useIsPhone } from "@/lib/use-is-phone";
import { swallowNextClick } from "@/lib/swallow-click";
import { cn } from "@/lib/utils";
import { useBoard } from "@/tasks/queries";
import { TaskLink } from "@/tasks/task-link";

import {
  type CalendarPeriod,
  daysOf,
  inPeriod,
  monthWeeks,
  periodOfToday,
  readPeriod,
  shiftPeriod,
  switchKind,
  tasksByDay,
  timeOf,
  weekDays,
  withoutDue,
  withPeriod,
} from "./calendar-grid";
import { type CalendarTarget, targetId, targetOf, useMoveDue } from "./calendar-move";
import { TaskTimeline } from "./task-timeline";
import { describeDeadline } from "@/tasks/deadline-text";
import { dragEnded, dragStarted } from "./drag-registry";

interface TaskCalendarProps {
  projectId: string;
  /** Whether tasks may be moved to another day by dragging them. */
  canEdit: boolean;
  /** Hides the tasks that do not pass the filter (C3). */
  visible?: ((task: TaskSummary) => boolean) | undefined;
}

const utc = (day: string) => new Date(`${day}T00:00:00.000Z`);
/** How many titles a day of the month shows before "+ n weitere". */
const SHOWN = 3;

/**
 * The tasks of a project in a calendar (C7), on the data of the board: a month with weeks
 * from Monday, or one week. A task stands on its due day on the clocks of who looks. A day of
 * the month is one control: it opens the list of its tasks. The week lists every task. What
 * has no due date waits below, under "Ohne Fälligkeit".
 *
 * Dragging a task with the pointer onto another day changes its due date and keeps its time
 * (C7); onto "Ohne Fälligkeit" it takes the due date away. The keyboard and a single tap do
 * the same in the task, under "Fälligkeit".
 */
export function TaskCalendar({ projectId, canEdit, visible }: TaskCalendarProps) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const phone = useIsPhone();
  const [params, setParams] = useSearchParams();
  const board = useBoard(projectId);
  const titleId = useId();
  const today = dateInZone(new Date(), user.timezone);
  const period = readPeriod(params, today);
  const days = daysOf(period);
  /** The day the keyboard stands on; inside the period shown. */
  const [cursor, setCursor] = useState(today);
  const active = days.includes(cursor)
    ? cursor
    : inPeriod(period, today)
      ? today
      : (days.find((day) => inPeriod(period, day)) ?? days[0] ?? today);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const moveDue = useMoveDue(projectId);
  const sensors = useSensors(
    // A few pixels of slack: a click opens and is no drag.
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // A long press: a quick swipe scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
  );
  const [dragging, setDragging] = useState<TaskSummary | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const follow = useRef(false);
  useEffect(() => {
    // The focus follows the keyboard once the day it went to is shown: a key that leaves the
    // period changes the address first, and the period comes a moment later.
    if (!follow.current || active !== cursor) return;
    follow.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-day="${active}"]`)?.focus();
  }, [active, cursor]);

  if (board.isPending) return <p role="status">{t("common.loading")}</p>;
  if (!board.data) return null;
  const tasks = visible ? board.data.tasks.filter(visible) : board.data.tasks;
  const byDay = tasksByDay(tasks, user.timezone);
  const undated = withoutDue(tasks);

  const locale = i18n.language;
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  const longDay = format({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const title =
    period.kind === "week"
      ? format({ day: "numeric", month: "short", year: "numeric" }).formatRange(
          utc(period.monday),
          utc(addDays(period.monday, 6)),
        )
      : format({ month: "long", year: "numeric" }).format(
          utc(days.find((day) => inPeriod(period, day)) ?? today),
        );

  const show = (next: CalendarPeriod) => {
    setParams(withPeriod(params, next), { replace: true });
  };
  /** Moves the keyboard to a day, and the calendar along when the day lies outside. */
  const goTo = (day: string) => {
    follow.current = true;
    setCursor(day);
    if (!inPeriod(period, day)) {
      const { year, month } = parseDay(day);
      show(period.kind === "week" ? periodOfToday("week", day) : { kind: "month", year, month });
    }
  };
  /** The same day of another month, or its last day when that month is shorter. */
  const byMonths = (months: number) => {
    const next = shiftMonth(active, months);
    return clampedDay(next.year, next.month, parseDay(active).day);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // The open list of a day is a React child of the grid, in a portal: its keys stay there.
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    const weekday = isoWeekday(active);
    const steps: Record<string, string> = {
      ArrowLeft: addDays(active, -1),
      ArrowRight: addDays(active, 1),
      ArrowUp: addDays(active, -7),
      ArrowDown: addDays(active, 7),
      Home: addDays(active, 1 - weekday),
      End: addDays(active, 7 - weekday),
      PageUp: period.kind === "week" ? addDays(active, -7) : byMonths(-1),
      PageDown: period.kind === "week" ? addDays(active, 7) : byMonths(1),
    };
    const target = steps[event.key];
    if (target === undefined) return;
    event.preventDefault();
    goTo(target);
  };

  const taskOf = (id: UniqueIdentifier) => tasks.find((task) => task.id === String(id));
  const targetName = (id: UniqueIdentifier | undefined) => {
    const target = id === undefined ? null : targetOf(String(id));
    if (!target) return null;
    return "day" in target ? longDay.format(utc(target.day)) : t("board.calendar.undated");
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      t("board.calendar.announce.start", { title: taskOf(active.id)?.title ?? "" }),
    onDragOver: ({ over }) => {
      const name = targetName(over?.id);
      return name ? t("board.calendar.announce.over", { target: name }) : undefined;
    },
    onDragEnd: ({ active, over }) => {
      const title = taskOf(active.id)?.title ?? "";
      const name = targetName(over?.id);
      return name
        ? t("board.calendar.announce.end", { title, target: name })
        : t("board.calendar.announce.cancel", { title });
    },
    onDragCancel: ({ active }) =>
      t("board.calendar.announce.cancel", { title: taskOf(active.id)?.title ?? "" }),
  };
  const finish = () => {
    setDragging(null);
    // The click that follows a drop opens nothing; Firefox sends it a moment later.
    swallowNextClick();
    dragEnded(projectId);
  };
  const dayLabel = (day: string) => {
    const count = byDay.get(day)?.length ?? 0;
    return `${longDay.format(utc(day))}${day === today ? `, ${t("date.today")}` : ""}, ${t(
      "board.calendar.taskCount",
      { count },
    )}`;
  };
  const dayList = (day: string) => (
    <div className="flex max-h-96 min-w-64 flex-col gap-1 overflow-y-auto p-2">
      {(byDay.get(day) ?? []).length === 0 ? (
        <p className="px-2 pb-2 text-muted-foreground">{t("board.calendar.noTasks")}</p>
      ) : (
        <ul className="flex flex-col">
          {(byDay.get(day) ?? []).map((task) => (
            <li key={task.id}>
              <CalendarTask
                task={task}
                timeZone={user.timezone}
                // The list goes when a task of it opens: on a phone it is a sheet that would
                // otherwise stay over the calendar.
                onOpen={() => {
                  setOpenDay(null);
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <DndContext
      sensors={sensors}
      // The day under the pointer, not the one a long row overlaps most.
      collisionDetection={pointerWithin}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: t("board.calendar.dragHelp") },
      }}
      onDragStart={({ active }) => {
        setDragging(taskOf(active.id) ?? null);
        dragStarted(projectId);
      }}
      onDragCancel={finish}
      onDragEnd={({ active, over }) => {
        const task = taskOf(active.id);
        const target = over ? targetOf(String(over.id)) : null;
        // The move is on its way before the drag counts as over: live updates wait for it.
        if (task && target) moveDue.move(task, target);
        finish();
      }}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={titleId} aria-live="polite" className="mr-auto text-lg font-semibold">
            {title}
          </h2>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setCursor(today);
              show(periodOfToday(period.kind, today));
            }}
          >
            {t("date.today")}
          </Button>
          <span className="flex">
            <Button
              type="button"
              variant="icon"
              aria-label={t(
                period.kind === "week" ? "board.calendar.previousWeek" : "date.previousMonth",
              )}
              onClick={() => {
                show(shiftPeriod(period, -1));
              }}
            >
              <ChevronLeftIcon aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="icon"
              aria-label={t(period.kind === "week" ? "board.calendar.nextWeek" : "date.nextMonth")}
              onClick={() => {
                show(shiftPeriod(period, 1));
              }}
            >
              <ChevronRightIcon aria-hidden="true" />
            </Button>
          </span>
          <Segmented
            name="kalender"
            aria-label={t("board.calendar.range")}
            value={period.kind}
            onValueChange={(kind) => {
              show(switchKind(period, kind, today));
            }}
            options={[
              {
                value: "month",
                label: (
                  <>
                    <CalendarDaysIcon aria-hidden="true" className="size-4 shrink-0" />
                    {t("board.calendar.month")}
                  </>
                ),
              },
              {
                value: "week",
                label: (
                  <>
                    <CalendarRangeIcon aria-hidden="true" className="size-4 shrink-0" />
                    {t("board.calendar.week")}
                  </>
                ),
              },
              {
                value: "timeline",
                label: (
                  <>
                    <ChartGanttIcon aria-hidden="true" className="size-4 shrink-0" />
                    {t("board.calendar.timeline")}
                  </>
                ),
              },
            ]}
          />
        </div>

        <FormError message={moveDue.message} />
        {period.kind === "timeline" ? (
          <TaskTimeline
            projectId={projectId}
            canEdit={canEdit}
            onDays={(task, end, start) => {
              moveDue.setDays(task, end, start);
            }}
            tasks={tasks}
            columns={board.data.columns}
            dependencies={board.data.dependencies ?? []}
            days={days}
            today={today}
            titleId={titleId}
          />
        ) : period.kind === "week" && phone ? (
          // On a phone the week is a list of days, one below the other.
          <ol aria-labelledby={titleId} className="flex flex-col gap-4">
            {weekDays(period.monday).map((day) => (
              <DropZone
                key={day}
                as="li"
                target={{ day }}
                className="flex flex-col gap-1 rounded-md"
              >
                <DayHead
                  day={day}
                  today={today}
                  label={longDay.format(utc(day))}
                  count={byDay.get(day)?.length ?? 0}
                />
                <DayTasks tasks={byDay.get(day) ?? []} timeZone={user.timezone} canEdit={canEdit} />
              </DropZone>
            ))}
          </ol>
        ) : (
          // The keys are handled once for the whole grid; the focus is on the days inside.
          // eslint-disable-next-line jsx-a11y/interactive-supports-focus
          <div
            ref={grid}
            role="grid"
            aria-labelledby={titleId}
            data-period={period.kind}
            className="flex flex-col"
            onKeyDown={onKeyDown}
          >
            <div role="row" className="grid grid-cols-7 border-b">
              {weekDays(days[0] ?? today).map((day) => (
                <span
                  key={day}
                  role="columnheader"
                  aria-label={format({ weekday: "long" }).format(utc(day))}
                  className="px-1.5 py-1.5 text-sm font-semibold text-muted-foreground"
                >
                  {format({ weekday: "short" }).format(utc(day)).replace(/\.$/, "")}
                </span>
              ))}
            </div>
            {(period.kind === "week"
              ? [weekDays(period.monday)]
              : monthWeeks(period.year, period.month)
            ).map((week) => (
              <div key={week[0]} role="row" className="grid grid-cols-7 border-b">
                {week.map((day) => (
                  <DropZone
                    key={day}
                    role="gridcell"
                    target={{ day }}
                    className={cn(
                      "min-w-0 border-r last:border-r-0",
                      period.kind === "week" && "min-h-64",
                    )}
                  >
                    {period.kind === "month" ? (
                      <Popup
                        open={openDay === day}
                        onOpenChange={(open) => {
                          setOpenDay(open ? day : null);
                        }}
                        label={longDay.format(utc(day))}
                        trigger={
                          <button
                            type="button"
                            data-day={day}
                            tabIndex={day === active ? 0 : -1}
                            aria-current={day === today ? "date" : undefined}
                            onFocus={() => {
                              setCursor(day);
                            }}
                            className={cn(
                              "flex w-full flex-col items-stretch gap-0.5 p-1 text-left outline-none hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
                              phone ? "min-h-14" : "min-h-28",
                              !inPeriod(period, day) && "text-muted-foreground",
                            )}
                          >
                            <span className="sr-only">{dayLabel(day)}</span>
                            <DayNumber day={day} today={today} />
                            <MonthTitles
                              tasks={byDay.get(day) ?? []}
                              timeZone={user.timezone}
                              compact={phone}
                              canEdit={canEdit}
                            />
                          </button>
                        }
                      >
                        {dayList(day)}
                      </Popup>
                    ) : (
                      <div className="flex flex-col gap-1 p-1">
                        <button
                          type="button"
                          data-day={day}
                          tabIndex={day === active ? 0 : -1}
                          aria-current={day === today ? "date" : undefined}
                          onFocus={() => {
                            setCursor(day);
                          }}
                          className="flex min-h-11 items-center rounded-md px-1 outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
                        >
                          <span className="sr-only">{dayLabel(day)}</span>
                          <DayNumber day={day} today={today} />
                        </button>
                        <DayTasks
                          tasks={byDay.get(day) ?? []}
                          timeZone={user.timezone}
                          canEdit={canEdit}
                        />
                      </div>
                    )}
                  </DropZone>
                ))}
              </div>
            ))}
          </div>
        )}

        <DropZone
          as="section"
          target={{ undated: true }}
          aria-labelledby={`${titleId}-undated`}
          className="flex flex-col gap-1 rounded-md"
        >
          <GroupHead
            id={`${titleId}-undated`}
            level={3}
            count={undated.length}
            countLabel={t("board.calendar.taskCount", { count: undated.length })}
          >
            {t("board.calendar.undated")}
          </GroupHead>
          {undated.length === 0 ? (
            <p className="text-muted-foreground">{t("board.calendar.allDated")}</p>
          ) : (
            <DayTasks tasks={undated} timeZone={user.timezone} canEdit={canEdit} />
          )}
        </DropZone>
      </div>
      <DragOverlay dropAnimation={null}>
        {dragging ? (
          <span className="block max-w-60 truncate rounded-md bg-raised px-2 py-1.5 text-sm font-medium shadow-float">
            {dragging.title}
          </span>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

/** A place a task can be dropped on: a day, or the group without due date. */
function DropZone({
  target,
  as: Tag = "div",
  role,
  className,
  children,
  ...aria
}: {
  target: CalendarTarget;
  as?: "div" | "li" | "section";
  role?: "gridcell";
  className?: string;
  children: ReactNode;
  "aria-labelledby"?: string;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: targetId(target) });
  return (
    <Tag
      ref={setNodeRef}
      role={role}
      {...aria}
      className={cn(className, isOver && "bg-well outline-2 -outline-offset-2 outline-primary")}
    >
      {children}
    </Tag>
  );
}

function DayNumber({ day, today }: { day: string; today: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-7 place-items-center rounded-full text-sm",
        day === today &&
          "font-semibold text-secondary-foreground inset-ring-[1.5px] inset-ring-primary",
      )}
    >
      {parseDay(day).day}
    </span>
  );
}

function DayHead({
  day,
  today,
  label,
  count,
}: {
  day: string;
  today: string;
  label: string;
  count: number;
}) {
  const { t } = useTranslation();
  return (
    <GroupHead level={3} count={count} countLabel={t("board.calendar.taskCount", { count })}>
      {label}
      {day === today ? (
        <span className="ml-2 font-normal text-muted-foreground">{t("date.today")}</span>
      ) : null}
    </GroupHead>
  );
}

/** The titles of a day in the month: a few, then how many more. Text only; the day opens. */
function MonthTitles({
  tasks,
  timeZone,
  compact,
  canEdit,
}: {
  tasks: readonly TaskSummary[];
  timeZone: string;
  compact: boolean;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  if (tasks.length === 0) return null;
  if (compact) {
    return (
      <span aria-hidden="true" className="text-xs font-semibold text-secondary-foreground">
        {tasks.length}
      </span>
    );
  }
  const now = new Date();
  return (
    <span aria-hidden="true" className="flex min-w-0 flex-col gap-0.5">
      {tasks.slice(0, SHOWN).map((task) => {
        const state = planState(task, now, timeZone);
        const time = timeOf(task, timeZone);
        return (
          <DragChip
            key={task.id}
            taskId={task.id}
            disabled={!canEdit}
            className={cn(
              "flex min-w-0 items-center gap-1 rounded-sm bg-well px-1.5 py-0.5 text-xs",
              task.done && "text-muted-foreground line-through",
            )}
          >
            {task.done ? <CheckIcon className="size-3 shrink-0" /> : null}
            {state === "overdue" ? (
              <AlertCircleIcon className="size-3 shrink-0 text-destructive" />
            ) : null}
            {task.deadline && !task.done ? <HourglassIcon className="size-3 shrink-0" /> : null}
            {time ? <span className="shrink-0 tabular-nums">{time}</span> : null}
            <span className="truncate" title={task.title}>
              {task.title}
            </span>
          </DragChip>
        );
      })}
      {tasks.length > SHOWN ? (
        <span className="px-1.5 text-xs text-muted-foreground">
          {t("board.calendar.more", { count: tasks.length - SHOWN })}
        </span>
      ) : null}
    </span>
  );
}

/**
 * A title in a day of the month that the pointer can drag to another day. It is text inside
 * the day's control, not a control of its own: a click goes to the day.
 */
function DragChip({
  taskId,
  disabled,
  className,
  children,
}: {
  taskId: string;
  disabled: boolean;
  className: string;
  children: ReactNode;
}) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: taskId, disabled });
  return (
    <span ref={setNodeRef} {...listeners} className={cn(className, isDragging && "opacity-40")}>
      {children}
    </span>
  );
}

function DayTasks({
  tasks,
  timeZone,
  canEdit = false,
  onClickCapture,
}: {
  tasks: readonly TaskSummary[];
  timeZone: string;
  /** Whether the tasks can be dragged to another day. */
  canEdit?: boolean;
  /** Sees the click after a drop first. */
  onClickCapture?: (event: MouseEvent) => void;
}) {
  if (tasks.length === 0) return null;
  return (
    <ul className="flex min-w-0 flex-col">
      {tasks.map((task) => (
        <DragRow key={task.id} taskId={task.id} disabled={!canEdit} onClickCapture={onClickCapture}>
          <CalendarTask task={task} timeZone={timeZone} />
        </DragRow>
      ))}
    </ul>
  );
}

/** A row of the week or of "Ohne Fälligkeit" that the pointer can drag to another day. */
function DragRow({
  taskId,
  disabled,
  onClickCapture,
  children,
}: {
  taskId: string;
  disabled: boolean;
  onClickCapture?: ((event: MouseEvent) => void) | undefined;
  children: ReactNode;
}) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: taskId, disabled });
  return (
    // The row is no control of its own: the link in it is. The pointer drags the row.
    <li
      ref={setNodeRef}
      {...listeners}
      onClickCapture={onClickCapture}
      className={cn(isDragging && "opacity-40")}
    >
      {children}
    </li>
  );
}

/** A task in a list of the calendar: a link of 44 px with its time and its state in words. */
function CalendarTask({
  task,
  timeZone,
  onOpen,
}: {
  task: TaskSummary;
  timeZone: string;
  onOpen?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const state = planState(task, new Date(), timeZone);
  const time = timeOf(task, timeZone);
  const deadline = describeDeadline(task, dateInZone(new Date(), timeZone), i18n.language, t);
  return (
    <TaskLink
      taskId={task.id}
      data-calendar-task={task.id}
      // The browser's own dragging of links would take the mouse from the calendar's.
      draggable={false}
      onClick={onOpen}
      className={cn(
        "flex min-h-11 min-w-0 items-center gap-1.5 rounded-md px-2 text-sm hover:bg-muted",
        task.done && "text-muted-foreground line-through",
      )}
    >
      {task.done ? <CheckIcon aria-hidden="true" className="size-3.5 shrink-0" /> : null}
      {state === "overdue" ? (
        <AlertCircleIcon aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />
      ) : null}
      {deadline ? <HourglassIcon aria-hidden="true" className="size-3.5 shrink-0" /> : null}
      {time ? <span className="shrink-0 tabular-nums text-muted-foreground">{time}</span> : null}
      <span className="truncate" title={task.title}>
        {task.title}
      </span>
      {task.done ? <span className="sr-only">, {t("board.calendar.done")}</span> : null}
      {state === "overdue" ? (
        <span className="sr-only">, {t("board.calendar.overdue")}</span>
      ) : null}
      {deadline ? <span className="sr-only">, {deadline}</span> : null}
    </TaskLink>
  );
}
