import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { hasProjectRole, MY_DAY_LIMIT, type MyDaySuggestion, type ViewTask } from "@hakerl/shared";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  GripVerticalIcon,
  ClipboardListIcon,
  ListTodoIcon,
  PlusIcon,
  SquareKanbanIcon,
  SunIcon,
  XIcon,
} from "lucide-react";
import { type MouseEvent, type TouchEvent, useEffect, useId, useRef, useState } from "react";
import { type TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { dragEnded, dragStarted } from "@/board/drag-registry";

import { DayPlan } from "@/ai/day-plan";
import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { QuickField } from "@/components/quick-field";
import { entryBody, useParsedEntry } from "@/tasks/quick-parse";
import { PasteLinesDialog } from "@/tasks/paste-lines";
import { insertAsLine, pastedBody } from "@/tasks/paste-state";
import type { PasteAt } from "@/tasks/pasted-lines";
import { QuickParts } from "@/tasks/quick-parts";
import { FocusStart } from "@/flows/focus-start";
import { HeaderActions } from "@/layout/header-actions";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { Dock } from "@/layout/dock";
import { usePageTitle } from "@/layout/page-title";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { useProjects } from "@/projects/queries";
import { useUpdateTask } from "@/tasks/queries";
import { TaskLink } from "@/tasks/task-link";
import { pointerListener } from "@/tasks/pointer-listener";
import type { RowEntry } from "@/tasks/row-actions";
import { TaskRowBody } from "@/tasks/task-row";
import { useCompactRows } from "@/lib/use-compact-rows";
import { swallowNextClick } from "@/lib/swallow-click";

import { Schedule } from "./schedule";
import { type MyDayView, readMyDayView, storeMyDayView } from "./schedule-layout";
import { WaitingApprovals } from "./waiting-approvals";
import { useMyDay, useMyDayMutations } from "./queries";
import { useTakeOffMyDay } from "./use-take-off";
import { EmptyState } from "@/components/empty-state";
import { GroupHead } from "@/components/group-head";
import { projectContext } from "@/tasks/row-context";
import { PrintButton } from "@/print/print-button";

const projectOf = projectContext;

interface RowProps {
  task: ViewTask;
  update: ReturnType<typeof useUpdateTask>;
  busy: boolean;
  onRemove: () => void;
  /** A row on a phone or under a finger (V54): one menu instead of the handle and the cross. */
  compact: boolean;
}

/** The entry "Aus Mein Tag entfernen" of the menu of a compact row (V54). */
function removeEntry(t: TFunction, busy: boolean, onRemove: () => void): RowEntry {
  return {
    label: t("tasks.removeFromMyDay"),
    icon: XIcon,
    disabled: busy,
    onSelect: onRemove,
  };
}

/** The button that takes a task off today's list. */
function RemoveButton({ task, busy, onRemove }: Omit<RowProps, "update" | "compact">) {
  const { t } = useTranslation();
  return (
    // Not disabled while a request runs: a disabled button would drop the keyboard focus.
    // The symbol button of the building blocks, as the menu of the row (V53).
    <Button
      type="button"
      variant="icon"
      data-refocus
      aria-label={t("myDay.remove", { title: task.title })}
      aria-disabled={busy}
      className="shrink-0 aria-disabled:opacity-50"
      onClick={() => {
        if (!busy) onRemove();
      }}
    >
      <XIcon aria-hidden="true" />
    </Button>
  );
}

/** A task of today that is done: it can be opened again or taken off the list. */
function DoneRow({ task, update, busy, onRemove, compact }: RowProps) {
  const { t } = useTranslation();
  return (
    <li data-task-row={task.id} className="flex items-start border-b">
      <div
        className={cn("flex min-w-0 flex-1 flex-wrap items-center gap-x-2", !compact && "pl-11")}
      >
        <TaskRowBody
          task={task}
          editable={hasProjectRole(task.role, "EDIT")}
          context={projectOf}
          update={update}
          compact={compact}
          menu={() => ({ entries: [removeEntry(t, busy, onRemove)] })}
        />
      </div>
      {compact ? null : <RemoveButton task={task} busy={busy} onRemove={onRemove} />}
    </li>
  );
}

/**
 * A row of today's list: a handle to move it, the task, and the way off the list. Compact
 * (V54) the row itself is moved with a long press, and the menu holds the rest.
 */
function SortableRow({
  task,
  update,
  busy,
  onRemove,
  compact,
  onStep,
  canUp,
  canDown,
}: RowProps & { onStep: (by: -1 | 1) => void; canUp: boolean; canDown: boolean }) {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id, attributes: { roleDescription: t("myDay.sortable") } });
  return (
    <li
      ref={setNodeRef}
      data-task-row={task.id}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "flex items-start border-b",
        // The row in the hand lies above the others and is outlined, not only tinted.
        isDragging && "relative z-10 rounded-md bg-(--page) outline-2 outline-primary",
      )}
    >
      {compact ? null : (
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={t("myDay.move", { title: task.title })}
          className="flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground"
        >
          <GripVerticalIcon aria-hidden="true" className="size-5" />
        </button>
      )}
      <div
        // Compact, a long press on the row picks it up, as on the board.
        {...(compact
          ? {
              ref: setActivatorNodeRef,
              onMouseDown: (event: MouseEvent) => {
                pointerListener(listeners, "onMouseDown")?.(event);
              },
              onTouchStart: (event: TouchEvent) => {
                pointerListener(listeners, "onTouchStart")?.(event);
              },
            }
          : {})}
        className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2"
      >
        <TaskRowBody
          task={task}
          editable={hasProjectRole(task.role, "EDIT")}
          context={projectOf}
          update={update}
          compact={compact}
          menu={() => ({
            entries: [
              ...(canUp
                ? [
                    {
                      label: t("tasks.moveUp"),
                      icon: ArrowUpIcon,
                      onSelect: () => {
                        onStep(-1);
                      },
                    },
                  ]
                : []),
              ...(canDown
                ? [
                    {
                      label: t("tasks.moveDown"),
                      icon: ArrowDownIcon,
                      onSelect: () => {
                        onStep(1);
                      },
                    },
                  ]
                : []),
              removeEntry(t, busy, onRemove),
            ],
          })}
        />
      </div>
      {compact ? null : <RemoveButton task={task} busy={busy} onRemove={onRemove} />}
    </li>
  );
}

/**
 * "Mein Tag" (B1, spec 4.3; V34): what the user plans for today. Tasks get here only
 * by adding: typed into the line at the top, taken from the suggestions, or sent from the
 * task view. The order is set by hand: with mouse or finger at the handle, or with the
 * keyboard (space, arrows, space). What is done today stands in a group of its own below.
 */
export function MyDayPage() {
  const { t, i18n } = useTranslation();
  const myDay = useMyDay();
  const projects = useProjects();
  const { add, remove, order, create } = useMyDayMutations();
  // Taken off, the notice offers the way back (V52).
  const takeOff = useTakeOffMyDay();
  const update = useUpdateTask();
  /** Where a new task goes: a project or list, or "" for the inbox. */
  const [target, setTarget] = useState("");
  /** The list, or the schedule of the day (B14). */
  const [view, setView] = useState<MyDayView>(readMyDayView);
  const viewName = useId();
  const [pasted, setPasted] = useState<{ lines: string[]; at: PasteAt } | null>(null);
  // Quick entry (B4): day, time, "#Projekt", "@Person" and "!Priorität" in the line. A
  // project named in the line wins over the choice at its end.
  const entry = useParsedEntry(
    (read) => {
      const { title, ...details } = entryBody(read);
      return create.mutateAsync({ title, projectId: read.projectId ?? (target || null), details });
    },
    { target: target || null, withProjects: true },
  );
  const todayId = useId();
  const suggestionsId = useId();
  const dayPlanId = useId();
  const doneId = useId();
  const hintId = useId();
  const addField = useRef<HTMLInputElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const phone = useIsPhone();
  const compact = useCompactRows();
  const todayList = useRef<HTMLUListElement>(null);
  const doneList = useRef<HTMLUListElement>(null);
  const suggestionList = useRef<HTMLUListElement>(null);
  /**
   * Where the keyboard focus goes after a row left its list: to the row that took its place,
   * the last row, or the field for a new task when the list is empty.
   */
  const refocus = useRef<{ list: "today" | "done" | "suggestions"; index: number } | null>(null);
  const settled = !add.isPending && !remove.isPending;
  useEffect(() => {
    const wanted = refocus.current;
    if (!wanted || !settled) return;
    refocus.current = null;
    // Only when the focus went away with the row. Somebody who has gone on meanwhile, e.g.
    // into the field for a new task, keeps their place.
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const list =
      wanted.list === "today"
        ? todayList.current
        : wanted.list === "done"
          ? doneList.current
          : suggestionList.current;
    const buttons = list?.querySelectorAll<HTMLElement>("[data-refocus]") ?? [];
    (buttons[Math.min(wanted.index, buttons.length - 1)] ?? addField.current)?.focus();
  }, [settled, myDay.data]);
  // A task that is checked off changes its group, and its row is built anew there: the
  // focus goes with it, onto its check. Native listener: the page is no control itself.
  const toggled = useRef<string | null>(null);
  useEffect(() => {
    const within = page.current;
    if (!within) return;
    const onChange = (event: Event) => {
      const row = event.target instanceof Element ? event.target.closest("[data-task-row]") : null;
      toggled.current = row?.getAttribute("data-task-row") ?? null;
    };
    within.addEventListener("change", onChange);
    return () => {
      within.removeEventListener("change", onChange);
    };
  }, [myDay.isSuccess]);
  useEffect(() => {
    const id = toggled.current;
    if (!id) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    toggled.current = null;
    page.current?.querySelector<HTMLElement>(`[data-task-row="${id}"] input`)?.focus();
  }, [myDay.data]);
  const sensors = useSensors(
    // A few pixels of slack: a tap on the handle is not a drag.
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // A finger picks a row up with a long press (V54); a quick swipe scrolls.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    // Scrolling that follows the keyboard happens at once, not as an animation.
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      scrollBehavior: "auto",
    }),
  );

  // Below the title: the day and how many tasks of "Heute" are still open.
  const openCount = myDay.data?.tasks.filter((task) => !task.done).length;
  const dayText = myDay.data
    ? new Intl.DateTimeFormat(i18n.language, {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "UTC",
      }).format(new Date(`${myDay.data.day}T00:00:00.000Z`))
    : undefined;
  usePageTitle(
    t("nav.myDay"),
    dayText === undefined
      ? undefined
      : `${dayText} · ${t("myDay.open", { count: openCount ?? 0 })}`,
  );

  if (myDay.isPending) return <p role="status">{t("common.loading")}</p>;
  if (myDay.isError) return <FormError message={errorMessage(t, myDay.error)} />;
  const { tasks, suggestions } = myDay.data;
  const open = tasks.filter((task) => !task.done);
  const done = tasks.filter((task) => task.done);
  const failure = add.error ?? remove.error ?? order.error ?? update.error;
  const titleOf = (id: string | number) => open.find((task) => task.id === id)?.title ?? "";
  const placeOf = (id: string | number) => open.findIndex((task) => task.id === id) + 1;
  // Where a new task can go: the inbox, and every project and list the user may edit.
  const places = (projects.data ?? []).filter((project) => hasProjectRole(project.role, "EDIT"));
  const targetName = places.find((place) => place.id === target)?.name ?? t("nav.inbox");

  // What the line understood (B4), below it.
  const parts = (
    <QuickParts
      entry={entry.parsed}
      onDismiss={(part) => {
        entry.dismiss(part);
        addField.current?.focus();
      }}
    />
  );
  const line = (
    <QuickField
      ref={addField}
      label={t("myDay.addLabel")}
      placeholder={t("myDay.addPlaceholder")}
      value={entry.text}
      onChange={entry.setText}
      onSubmit={entry.submit}
      onPasteLines={(lines, at) => {
        setPasted({ lines, at });
      }}
      end={
        <Select
          variant="bare"
          aria-label={t("myDay.target")}
          className="relative inline-flex h-7 max-w-42 shrink-0 md:max-w-44 items-center gap-1.5 rounded-full bg-well pr-2 pl-2.5 text-sm font-medium text-foreground before:absolute before:inset-x-0 before:-inset-y-2"
          face={
            <>
              {target ? (
                <SquareKanbanIcon
                  aria-hidden="true"
                  className={cn("size-3.5 shrink-0 md:hidden", entry.text === "" && "hidden")}
                />
              ) : (
                <ClipboardListIcon aria-hidden="true" className="size-3.5 shrink-0" />
              )}
              {/* On a phone the text needs the room while it is typed; the symbol stays. */}
              <span
                className={cn("truncate", entry.text !== "" && "max-md:hidden")}
                title={targetName}
              >
                {targetName}
              </span>
              <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
            </>
          }
          value={target}
          onValueChange={setTarget}
          options={[
            {
              value: "",
              label: t("nav.inbox"),
              icon: <ClipboardListIcon aria-hidden="true" className="size-4.5 shrink-0" />,
            },
            ...places.map((place) => ({
              value: place.id,
              label: place.name,
              icon:
                place.kind === "LIST" ? (
                  <ListTodoIcon aria-hidden="true" className="size-4.5 shrink-0" />
                ) : (
                  <SquareKanbanIcon aria-hidden="true" className="size-4.5 shrink-0" />
                ),
            })),
          ]}
        />
      }
    />
  );

  // Several lines pasted at once (B8): each becomes a task for today, where the line says or
  // where the choice at the end of the field points; "Mein Tag" holds at most 100.
  const pasteDialog = pasted ? (
    <PasteLinesDialog
      lines={pasted.lines}
      options={{ target: target || null, withProjects: true }}
      place={{ kind: "today" }}
      room={MY_DAY_LIMIT - myDay.data.tasks.length}
      create={(task) => {
        const { title, ...details } = pastedBody(task);
        return create.mutateAsync({
          title,
          projectId: task.entry.projectId ?? (target || null),
          details,
        });
      }}
      onCancel={() => {
        setPasted(null);
      }}
      onDone={() => {
        setPasted(null);
      }}
      onInsertAsLine={(text) => {
        entry.setText(insertAsLine(pasted.at, text));
        setPasted(null);
      }}
      returnFocus={() => addField.current}
    />
  ) : null;

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = open.map((task) => task.id);
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    // What is done keeps its place behind what is open.
    order.mutate([...arrayMove(ids, from, to), ...done.map((task) => task.id)]);
  };

  return (
    <div
      ref={page}
      className={cn("flex flex-col gap-4", view === "plan" ? "max-w-300" : "max-w-180")}
    >
      {pasteDialog}
      {/* The focus tunnel (B12) goes through the open tasks of the day, in their order. */}
      {phone ? null : (
        <HeaderActions>
          <FocusStart tasks={open} variant="secondary" />
          <PrintButton />
        </HeaderActions>
      )}
      <FormError
        message={
          entry.failed
            ? t("errors.entryNotSaved", {
                text: entry.failed.text,
                reason: errorMessage(t, entry.failed.error),
              })
            : failure
              ? errorMessage(t, failure)
              : null
        }
      />
      {/*
        Enter adds the task; the small control in the line says where it goes. On a phone the
        line stands at the bottom, above the bottom bar (V37).
      */}
      {phone ? (
        <Dock>
          {line}
          <div className="mt-2 empty:hidden">{parts}</div>
        </Dock>
      ) : (
        <div className="flex flex-col gap-2">
          {line}
          {parts}
        </div>
      )}
      {/* What this list is, and where an entry stands besides (V71). */}
      <p className="text-muted-foreground">{t("myDay.how")}</p>
      <Segmented
        name={viewName}
        aria-label={t("schedule.view")}
        value={view}
        onValueChange={(next: MyDayView) => {
          setView(next);
          storeMyDayView(next);
        }}
        options={[
          { value: "list", label: t("schedule.list") },
          { value: "plan", label: t("schedule.plan") },
        ]}
        className="self-start print:hidden"
      />

      <WaitingApprovals />

      {view === "plan" ? (
        <Schedule info={myDay.data} />
      ) : (
        <section aria-labelledby={todayId} className="flex flex-col gap-1">
          <GroupHead
            id={todayId}
            count={open.length}
            end={phone ? <FocusStart tasks={open} variant="plain" /> : undefined}
          >
            {t("myDay.today")}
          </GroupHead>
          {open.length === 0 ? (
            <EmptyState
              icon={SunIcon}
              level={3}
              // Nothing planned, or everything that was planned is done: two different days.
              title={t(done.length > 0 ? "empty.myDayDone.title" : "empty.myDay.title")}
              text={t(
                done.length > 0
                  ? "empty.myDayDone.text"
                  : phone
                    ? "empty.myDay.textPhone"
                    : "empty.myDay.text",
              )}
              action={
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    addField.current?.focus();
                  }}
                >
                  <PlusIcon aria-hidden="true" />
                  {t("empty.newTask")}
                </Button>
              }
            />
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              // Places are known before a drag starts: an arrow key right after picking a row
              // up must not be lost while the rows are still being measured.
              measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
              // While a row is in the hand the live updates (D6) wait with "Mein Tag".
              onDragStart={() => {
                dragStarted("my-day");
              }}
              onDragEnd={(event) => {
                // A row let go over a link: the click that follows opens nothing (V54).
                swallowNextClick();
                dragEnded("my-day");
                onDragEnd(event);
              }}
              onDragCancel={() => {
                swallowNextClick();
                dragEnded("my-day");
              }}
              accessibility={{
                screenReaderInstructions: { draggable: t("myDay.dragHelp") },
                announcements: {
                  onDragStart: ({ active }) =>
                    t("myDay.announce.start", {
                      title: titleOf(active.id),
                      place: placeOf(active.id),
                      count: open.length,
                    }),
                  onDragOver: ({ active, over }) =>
                    over
                      ? t("myDay.announce.over", {
                          title: titleOf(active.id),
                          place: placeOf(over.id),
                          count: open.length,
                        })
                      : undefined,
                  onDragEnd: ({ active, over }) =>
                    t("myDay.announce.end", {
                      title: titleOf(active.id),
                      place: placeOf(over ? over.id : active.id),
                      count: open.length,
                    }),
                  onDragCancel: ({ active }) =>
                    t("myDay.announce.cancel", { title: titleOf(active.id) }),
                },
              }}
            >
              <SortableContext
                items={open.map((task) => task.id)}
                strategy={verticalListSortingStrategy}
              >
                {/* The list is a container: rows lay themselves out by its width. */}
                <ul ref={todayList} className="@container flex flex-col">
                  {open.map((task, index) => (
                    <SortableRow
                      key={task.id}
                      task={task}
                      update={update}
                      busy={!settled}
                      compact={compact}
                      canUp={index > 0}
                      canDown={index < open.length - 1}
                      onRemove={() => {
                        refocus.current = { list: "today", index };
                        takeOff(remove, task);
                      }}
                      onStep={(by) => {
                        const ids = open.map((entry) => entry.id);
                        const to = index + by;
                        if (to < 0 || to >= ids.length) return;
                        order.mutate([
                          ...arrayMove(ids, index, to),
                          ...done.map((entry) => entry.id),
                        ]);
                      }}
                    />
                  ))}
                </ul>
              </SortableContext>
            </DndContext>
          )}
        </section>
      )}

      {/*
        The plan of the day by the AI while it is open, as a section of its own with its own
        number (V55); below it the suggestions, with the button at the end of their heading.
        With the plan open and no suggestions, the section "Vorschläge" is not shown: its 0
        would read as if the plan had nothing.
      */}
      <DayPlan>
        {({ button, rest, plan, planCount, noticeId }) => (
          <>
            {plan ? (
              <section aria-labelledby={dayPlanId} className="flex flex-col gap-1">
                <GroupHead
                  id={dayPlanId}
                  count={planCount}
                  countLabel={t("nav.count", { count: planCount })}
                >
                  {t("myDay.dayPlan")}
                </GroupHead>
                {plan}
              </section>
            ) : null}
            {suggestions.length === 0 && (plan || (!button && !rest)) ? (
              // The sentences about a limit or a plan taken over still have their place.
              plan ? (
                rest
              ) : null
            ) : (
              <section aria-labelledby={suggestionsId} className="flex flex-col gap-1">
                <GroupHead id={suggestionsId} count={suggestions.length} end={button}>
                  {t("myDay.suggestions")}
                </GroupHead>
                <p id={hintId} className="-mt-1 text-sm text-muted-foreground">
                  {t("myDay.suggestionsHint")}
                  {noticeId ? (
                    <>
                      {" "}
                      <span id={noticeId}>{t("ai.notice")}</span>
                    </>
                  ) : null}
                </p>
                {rest}
                {suggestions.length === 0 ? null : (
                  <ul ref={suggestionList} className="flex flex-col">
                    {suggestions.map((task: MyDaySuggestion, index) => (
                      <li key={task.id} className="flex items-center gap-3 border-b">
                        <TaskLink
                          taskId={task.id}
                          className="flex min-h-15 min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-md py-1.5 font-medium"
                        >
                          <span className="name-wrap">{task.title}</span>
                          <span className="name-wrap text-sm font-normal text-muted-foreground">
                            {t(`myDay.reason.${task.reason}`)} · {task.projectName}
                          </span>
                        </TaskLink>
                        <Button
                          type="button"
                          variant="plain"
                          data-refocus
                          aria-label={t("myDay.addSuggestion", { title: task.title })}
                          aria-disabled={!settled}
                          className="aria-disabled:opacity-50"
                          onClick={() => {
                            if (!settled) return;
                            refocus.current = { list: "suggestions", index };
                            add.mutate(task.id);
                          }}
                        >
                          <PlusIcon aria-hidden="true" />
                          <span className="max-md:sr-only">{t("myDay.addShort")}</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </DayPlan>

      {done.length === 0 ? null : (
        <section aria-labelledby={doneId} className="flex flex-col gap-1">
          <GroupHead id={doneId} count={done.length}>
            {t("myDay.doneToday")}
          </GroupHead>
          <ul ref={doneList} className="@container flex flex-col">
            {done.map((task, index) => (
              <DoneRow
                key={task.id}
                task={task}
                update={update}
                busy={!settled}
                compact={compact}
                onRemove={() => {
                  refocus.current = { list: "done", index };
                  takeOff(remove, task);
                }}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
