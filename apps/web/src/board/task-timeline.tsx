import {
  type ColumnInfo,
  daysBetween,
  type Dependency,
  planState,
  isoWeekday,
  type TaskSummary,
} from "@hakerl/shared";
import {
  AlertCircleIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DiamondIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { type CSSProperties, type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { useUser } from "@/auth/user-context";
import { GroupHead } from "@/components/group-head";
import { cn } from "@/lib/utils";
import { MilestoneMark } from "@/tasks/milestone-mark";
import { describeDeadline } from "@/tasks/deadline-text";
import { TaskLink } from "@/tasks/task-link";

import { dragEnded, dragStarted } from "./drag-registry";
import {
  DAY_WIDTH,
  daysAfterDrag,
  type DragPart,
  GROUP_HEIGHT,
  ROW_HEIGHT,
  startsEarly,
  type TimelineBar,
  timelineGroups,
  timelineLines,
} from "./timeline-layout";

const utc = (day: string) => new Date(`${day}T00:00:00.000Z`);

interface TaskTimelineProps {
  projectId: string;
  /** Whether the user may change the days of the tasks by dragging (C12). */
  canEdit: boolean;
  /** Sets the days of a task after a drag: the due date and, when it changes, the start. */
  onDays: (task: TaskSummary, end: string, start?: string) => void;
  tasks: readonly TaskSummary[];
  columns: readonly ColumnInfo[];
  dependencies: readonly Dependency[];
  /** The days of the month shown, first to last. */
  days: readonly string[];
  today: string;
  /** The heading of the calendar, which names the month. */
  titleId: string;
}

/** The colour of a bar by the state of its task: overdue, done, or open (Gestaltung 2, chart). */
function tone(task: TaskSummary, now: Date, timeZone: string) {
  if (task.done) return "done";
  return planState(task, now, timeZone) === "overdue" ? "overdue" : "open";
}
const FILL = {
  open: "bg-(--chart-open)",
  done: "bg-(--chart-done)",
  overdue: "bg-(--chart-overdue)",
} as const;
const LINE = {
  open: "border-(--chart-open)",
  done: "border-(--chart-done)",
  overdue: "border-(--chart-overdue)",
} as const;
const TEXT = {
  open: "text-(--chart-open)",
  done: "text-(--chart-done)",
  overdue: "text-(--chart-overdue)",
} as const;

/**
 * The timeline of a project (C12, design guide "Zeitleiste"), the third kind of the
 * calendar: the days of a month side by side, one row per task with a due date, grouped by
 * the columns of the board. A bar runs from the start to the due date and is filled as far as
 * the task has got (A18); a milestone is a diamond (C14); lines lead from predecessors to
 * their successors (A14). The titles stay in place when the timeline scrolls sideways. Every
 * row is a link that says all of this in words.
 */
export function TaskTimeline({
  projectId,
  canEdit,
  onDays,
  tasks,
  columns,
  dependencies,
  days,
  today,
  titleId,
}: TaskTimelineProps) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const now = new Date();
  const headId = useId();
  const sensors = useSensors(
    // A few pixels of slack: a click is no drag.
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // A long press: a quick swipe scrolls the timeline.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
  );
  /** The bar on its way: which task, which part, and by how many days so far. */
  const [drag, setDrag] = useState<{ taskId: string; part: DragPart; days: number } | null>(null);
  const groups = timelineGroups(tasks, columns, days, user.timezone);
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(i18n.language, { ...options, timeZone: "UTC" });
  const shortDay = format({ day: "numeric", month: "short" });
  const weekday = format({ weekday: "narrow" });

  // Where each row stands, for the lines between them.
  const bars = new Map<string, TimelineBar>();
  const top = new Map<string, number>();
  let y = 0;
  for (const group of groups) {
    y += GROUP_HEIGHT;
    for (const bar of group.bars) {
      bars.set(bar.task.id, bar);
      top.set(bar.task.id, y);
      y += ROW_HEIGHT;
    }
  }
  const lines = timelineLines(dependencies, bars, top);
  const height = y;
  const width = days.length * DAY_WIDTH;
  const todayIndex = days.indexOf(today);
  const titleOf = new Map(tasks.map((task) => [task.id, task.title]));
  // Predecessors of each task that stand in the timeline, and whether it starts too soon.
  const waitsFor = new Map<string, { title: string; early: boolean }[]>();
  for (const { fromId, toId } of dependencies) {
    const before = bars.get(fromId);
    const after = bars.get(toId);
    if (!before || !after) continue;
    const list = waitsFor.get(toId) ?? [];
    list.push({ title: titleOf.get(fromId) ?? "", early: startsEarly(before, after) });
    waitsFor.set(toId, list);
  }

  if (groups.length === 0) {
    return <p className="text-muted-foreground">{t("board.timeline.empty")}</p>;
  }

  const spoken = (bar: TimelineBar) => {
    const parts = [
      bar.start === bar.end
        ? shortDay.format(utc(bar.end))
        : shortDay.formatRange(utc(bar.start), utc(bar.end)),
    ];
    if (bar.task.done) parts.push(t("tasks.done"));
    else if (planState(bar.task, now, user.timezone) === "overdue")
      parts.push(t("board.calendar.overdue"));
    const deadline = describeDeadline(bar.task, today, i18n.language, t);
    if (deadline) parts.push(deadline);
    if (!bar.task.milestone) {
      parts.push(t("tasks.progress.percent", { value: bar.task.progress ?? 0 }));
    }
    const waits = waitsFor.get(bar.task.id) ?? [];
    if (waits.length > 0) {
      parts.push(
        t("board.timeline.waitsFor", { titles: waits.map((entry) => entry.title).join(", ") }),
      );
    }
    const early = waits.find((entry) => entry.early);
    if (early) parts.push(t("board.timeline.early", { title: early.title }));
    return parts.join(", ");
  };

  /** The bar as it stands while it is dragged: its new days, cut to the month. */
  const preview = (bar: TimelineBar): TimelineBar => {
    if (drag?.taskId !== bar.task.id) return bar;
    const next = daysAfterDrag(
      bar,
      bar.task.startDate != null,
      bar.task.milestone === true,
      drag.part,
      drag.days,
    );
    if (!next) return bar;
    // Without a start of its own a moved bar stays one day long.
    const start = next.start ?? (bar.task.startDate != null ? bar.start : next.end);
    const first = days[0] ?? next.end;
    const index = (day: string) => Math.round(daysBetween(first, day));
    return {
      ...bar,
      start,
      end: next.end,
      from: Math.max(0, index(start)),
      to: Math.min(days.length - 1, index(next.end)),
      before: start < first,
      after: next.end > (days.at(-1) ?? next.end),
      // Dragged out of the month altogether: a hint at the edge instead of a bar.
      outside: index(next.end) < 0 ? "earlier" : index(start) > days.length - 1 ? "later" : null,
    };
  };
  const dragOf = (id: unknown): { part: DragPart; bar: TimelineBar | undefined } | null => {
    const [part, taskId] = String(id).split(":");
    if (part !== "move" && part !== "start" && part !== "end") return null;
    return { part, bar: taskId ? bars.get(taskId) : undefined };
  };
  const daysOf = (x: number) => Math.round(x / DAY_WIDTH);
  return (
    <DndContext
      sensors={sensors}
      accessibility={{
        // Dragging is for the pointer only; the keyboard changes the days in the task.
        announcements: {
          onDragStart: () => undefined,
          onDragOver: () => undefined,
          onDragEnd: () => undefined,
          onDragCancel: () => undefined,
        },
        screenReaderInstructions: { draggable: "" },
      }}
      onDragStart={({ active }) => {
        const found = dragOf(active.id);
        if (!found?.bar) return;
        setDrag({ taskId: found.bar.task.id, part: found.part, days: 0 });
        dragStarted(projectId);
      }}
      onDragMove={({ active, delta }) => {
        const found = dragOf(active.id);
        if (!found?.bar) return;
        setDrag({ taskId: found.bar.task.id, part: found.part, days: daysOf(delta.x) });
      }}
      onDragCancel={() => {
        setDrag(null);
        dragEnded(projectId);
      }}
      onDragEnd={({ active, delta }) => {
        const found = dragOf(active.id);
        const bar = found?.bar;
        if (found && bar) {
          const next = daysAfterDrag(
            bar,
            bar.task.startDate != null,
            bar.task.milestone === true,
            found.part,
            daysOf(delta.x),
          );
          // On its way before the drag counts as over: live updates wait for it.
          if (next) onDays(bar.task, next.end, next.start);
        }
        setDrag(null);
        dragEnded(projectId);
      }}
    >
      <div
        role="region"
        aria-labelledby={titleId}
        // The timeline scrolls in its own area, the page never does; the keyboard reaches it
        // through the links in it. "relative": the texts for screen readers roll with it.
        className="relative overflow-x-auto rounded-md [--timeline-title:12.5rem] max-md:[--timeline-title:8.5rem]"
      >
        <div
          className="relative min-w-max"
          style={{ width: `calc(var(--timeline-title) + ${String(width)}px)` }}
        >
          {/* The days of the month, as a head that only shows. */}
          <div id={headId} aria-hidden="true" className="flex h-10 border-b">
            <div className="sticky left-0 z-10 w-(--timeline-title) shrink-0 bg-(--page)" />
            {days.map((day) => (
              <div
                key={day}
                className={cn(
                  "flex shrink-0 flex-col items-center justify-center text-xs text-muted-foreground",
                  isoWeekday(day) >= 6 && "bg-well",
                  day === today && "font-semibold text-foreground",
                )}
                style={{ width: DAY_WIDTH }}
              >
                <span>{weekday.format(utc(day))}</span>
                <span>{Number(day.slice(8))}</span>
              </div>
            ))}
          </div>

          <div className="relative">
            {/* Weekends, today and the lines lie behind and over the rows; they only show. */}
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-(--timeline-title)"
              width={width}
              height={height}
            >
              {days.map((day, index) =>
                isoWeekday(day) >= 6 ? (
                  <rect
                    key={day}
                    x={index * DAY_WIDTH}
                    y={0}
                    width={DAY_WIDTH}
                    height={height}
                    className="fill-well"
                  />
                ) : null,
              )}
              {todayIndex >= 0 ? (
                <line
                  x1={todayIndex * DAY_WIDTH + DAY_WIDTH / 2}
                  x2={todayIndex * DAY_WIDTH + DAY_WIDTH / 2}
                  y1={0}
                  y2={height}
                  className="stroke-primary"
                  strokeWidth={2}
                />
              ) : null}
            </svg>
            {groups.map((group) => (
              <TimelineGroup
                key={group.column.id}
                name={group.column.name}
                count={group.bars.length}
              >
                {group.bars.map((bar) => {
                  const state = tone(bar.task, now, user.timezone);
                  const early = (waitsFor.get(bar.task.id) ?? []).filter((entry) => entry.early);
                  return (
                    <li key={bar.task.id} className="flex" style={{ height: ROW_HEIGHT }}>
                      <div className="sticky left-0 z-10 flex w-(--timeline-title) shrink-0 border-r bg-(--page) pr-2">
                        <TaskLink
                          taskId={bar.task.id}
                          data-timeline-task={bar.task.id}
                          // The visible title first, then what the bar shows (WCAG 2.5.3). The
                          // link fills the row: a target of 44 px.
                          aria-label={`${bar.task.milestone ? `${t("tasks.milestone.spoken")} ` : ""}${bar.task.title}, ${spoken(bar)}`}
                          className={cn(
                            "flex min-w-0 flex-1 flex-col justify-center rounded-sm hover:underline",
                            early.length > 0 && "pb-4",
                          )}
                        >
                          <span
                            title={bar.task.title}
                            className={cn(
                              "truncate text-sm font-medium",
                              bar.task.done && "text-muted-foreground line-through",
                            )}
                          >
                            {bar.task.milestone ? <MilestoneMark /> : null}
                            {bar.task.title}
                          </span>
                        </TaskLink>
                        {early.length > 0 ? (
                          // In the name of the link already: here for the eyes only, over the
                          // lower part of the link, so that the link holds its title alone.
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute bottom-1.5 left-0 flex max-w-[calc(100%-0.5rem)] min-w-0 items-center gap-1 text-xs text-destructive"
                          >
                            <TriangleAlertIcon className="size-3 shrink-0" />
                            <span className="truncate">
                              {t("board.timeline.early", { title: early[0]?.title ?? "" })}
                            </span>
                          </span>
                        ) : null}
                      </div>
                      <div aria-hidden="true" className="relative shrink-0" style={{ width }}>
                        <Bar
                          bar={preview(bar)}
                          state={state}
                          shortDay={shortDay}
                          movable={canEdit && !bar.task.done}
                          dragging={drag?.taskId === bar.task.id}
                        />
                        <DeadlineLine task={bar.task} days={days} />
                      </div>
                    </li>
                  );
                })}
              </TimelineGroup>
            ))}
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-(--timeline-title) overflow-visible"
              width={width}
              height={height}
            >
              <defs>
                <marker
                  id={`${headId}-arrow`}
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="8"
                  markerHeight="8"
                  orient="auto"
                >
                  <path d="M 0 0 L 8 4 L 0 8 z" className="fill-muted-foreground" />
                </marker>
              </defs>
              {lines.map((line) => (
                <path
                  key={`${line.fromId}-${line.toId}`}
                  data-line={`${line.fromId} ${line.toId}`}
                  d={line.path}
                  fill="none"
                  strokeWidth={1.5}
                  strokeDasharray={line.early ? "4 3" : undefined}
                  className={line.early ? "stroke-destructive" : "stroke-muted-foreground"}
                  markerEnd={`url(#${headId}-arrow)`}
                />
              ))}
            </svg>
          </div>
        </div>
      </div>
    </DndContext>
  );
}

/**
 * The hard deadline (A20) of an open task: a line at the end of its day, over the whole row.
 * The words for it stand in the name of the link.
 */
function DeadlineLine({ task, days }: { task: TaskSummary; days: readonly string[] }) {
  const index = task.deadline && !task.done ? days.indexOf(task.deadline) : -1;
  if (index < 0) return null;
  return (
    <span
      data-deadline-line={task.id}
      className="pointer-events-none absolute inset-y-1 w-0.5 rounded-full bg-destructive"
      style={{ left: (index + 1) * DAY_WIDTH - 1 }}
    />
  );
}

function TimelineGroup({
  name,
  count,
  children,
}: {
  name: string;
  count: number;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <div
        className="sticky left-0 flex w-(--timeline-title) items-end"
        style={{ height: GROUP_HEIGHT }}
      >
        <GroupHead
          id={id}
          level={3}
          count={count}
          countLabel={t("board.calendar.taskCount", { count })}
        >
          {name}
        </GroupHead>
      </div>
      <ul>{children}</ul>
    </section>
  );
}

/** A part of a bar that the pointer can take (C12): the bar itself, or one of its ends. */
function Grip({
  id,
  className,
  style,
  children,
}: {
  id: string;
  className: string;
  style: CSSProperties;
  children?: ReactNode;
}) {
  // Only the pointer: the timeline shows, the keyboard changes the days in the task.
  const { listeners, setNodeRef } = useDraggable({ id });
  return (
    <span ref={setNodeRef} {...listeners} className={className} style={style}>
      {children}
    </span>
  );
}

/** The bar of a task, or its diamond, or a hint at the edge when it lies outside the month. */
function Bar({
  bar,
  state,
  shortDay,
  movable,
  dragging,
}: {
  bar: TimelineBar;
  state: keyof typeof FILL;
  shortDay: Intl.DateTimeFormat;
  movable: boolean;
  dragging: boolean;
}) {
  const { t } = useTranslation();
  if (bar.outside) {
    const earlier = bar.outside === "earlier";
    return (
      <span
        className={cn(
          "absolute top-1/2 flex -translate-y-1/2 items-center gap-0.5 text-xs text-muted-foreground",
          earlier ? "left-1" : "right-1",
        )}
      >
        {earlier ? <ChevronLeftIcon className="size-3.5" /> : null}
        {t(earlier ? "board.timeline.until" : "board.timeline.from", {
          day: shortDay.format(utc(earlier ? bar.end : bar.start)),
        })}
        {earlier ? null : <ChevronRightIcon className="size-3.5" />}
      </span>
    );
  }
  const grab = movable ? (dragging ? "cursor-grabbing" : "cursor-grab") : "";
  if (bar.task.milestone) {
    const style = { left: bar.from * DAY_WIDTH + DAY_WIDTH / 2 - 10 };
    const diamond = <DiamondIcon className={cn("size-4 fill-current", TEXT[state])} />;
    return movable ? (
      <Grip
        id={`move:${bar.task.id}`}
        className={cn(
          "absolute top-1/2 flex size-5 -translate-y-1/2 items-center justify-center",
          grab,
        )}
        style={style}
      >
        {diamond}
      </Grip>
    ) : (
      <span
        className="absolute top-1/2 flex size-5 -translate-y-1/2 items-center justify-center"
        style={style}
      >
        {diamond}
      </span>
    );
  }
  const progress = bar.task.done ? 100 : (bar.task.progress ?? 0);
  const left = bar.from * DAY_WIDTH + 2;
  const width = (bar.to - bar.from + 1) * DAY_WIDTH - 4;
  const look = cn(
    "absolute top-1/2 flex h-5 -translate-y-1/2 items-center overflow-hidden rounded-full border-2 bg-card",
    LINE[state],
    bar.before && "rounded-l-none",
    bar.after && "rounded-r-none",
    dragging && "shadow-float",
    grab,
  );
  const inside = (
    <>
      <span
        className={cn("absolute inset-y-0 left-0", FILL[state])}
        style={{ width: `${String(progress)}%` }}
      />
      {bar.before ? <ChevronLeftIcon className="relative size-3 text-foreground" /> : null}
      {state === "overdue" ? (
        <AlertCircleIcon className="relative ml-auto size-3 shrink-0 text-foreground" />
      ) : null}
      {bar.after ? <ChevronRightIcon className="relative ml-auto size-3 text-foreground" /> : null}
    </>
  );
  if (!movable) {
    return (
      <span data-bar={bar.task.id} className={look} style={{ left, width }}>
        {inside}
      </span>
    );
  }
  // The ends take 8 px each, a little beyond the bar: there the pointer changes one day only.
  const end = "absolute top-1/2 z-10 h-6 w-2.5 -translate-y-1/2 cursor-ew-resize";
  return (
    <>
      <Grip id={`move:${bar.task.id}`} className={look} style={{ left, width }}>
        <span data-bar={bar.task.id} className="contents">
          {inside}
        </span>
      </Grip>
      {bar.before ? null : (
        <Grip id={`start:${bar.task.id}`} className={end} style={{ left: left - 4 }} />
      )}
      {bar.after ? null : (
        <Grip id={`end:${bar.task.id}`} className={end} style={{ left: left + width - 6 }} />
      )}
    </>
  );
}
