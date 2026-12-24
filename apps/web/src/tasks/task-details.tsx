import {
  deadlineState,
  dueDay,
  dueState,
  type ProjectFieldInfo,
  type TaskDetails,
  timeInZone,
} from "@hakerl/shared";
import { useQueries } from "@tanstack/react-query";
import {
  ChevronDownIcon,
  PlusIcon,
  BellIcon,
  BuildingIcon,
  CalendarArrowRightIcon,
  CalendarIcon,
  DiamondIcon,
  FlagIcon,
  GaugeIcon,
  HourglassIcon,
  RepeatIcon,
  TagIcon,
  UserIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useUser } from "@/auth/user-context";
import { describeDay } from "@/lib/day-text";
import { useToday } from "@/lib/use-today";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { AlsoInDetail } from "./also-in";
import { AddFace, DETAIL_ADD, DETAIL_ROW, DetailLine, DetailPopup, RowFace } from "./detail-row";
import { DueForm } from "./due-form";
import { DueLabel } from "./due-label";
import { LabelChip } from "./label-chip";
import { useReminders } from "./queries";
import { RecurrenceForm } from "./recurrence-form";
import { DeadlineForm, StartForm } from "./start-form";
import { describeRecurrence, formatDay } from "./recurrence-text";
import { Reminders } from "./reminders";
import {
  AssigneeEditor,
  AssigneeSummary,
  CustomerField,
  PriorityField,
  ProgressField,
} from "./task-fields";
import { TaskLabels } from "./task-labels";
import { TimeDetail } from "./time";
import { OwnFieldDetail } from "./own-fields";
import { api } from "@/api/client";
import { fieldsKey, useProjectFields } from "@/projects/fields-query";

/**
 * The due date in a row of details. The day reads as in the date field it opens ("Heute",
 * "Morgen", "So., 29. Nov."), in the colour of text. What is overdue says so in words and in
 * the colour of danger, and names the day after that.
 */
function DueValue({ task, date, time }: { task: TaskDetails; date: string; time: string }) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const today = useToday();
  const state = dueState(task, new Date(), user.timezone);
  const day = date ? describeDay(date, time, today, i18n.language, t) : "";
  if (state === "overdue" || state === "today") {
    return (
      <>
        <DueLabel task={task} />{" "}
        {state === "overdue" ? <span className="text-muted-foreground">{day}</span> : null}
      </>
    );
  }
  return (
    <span data-due={state} className="text-foreground">
      {day}
    </span>
  );
}

interface Detail {
  key: string;
  /** Whether it stands as a row; else a button with a plus behind "Mehr hinzufügen". */
  set: boolean;
  node: ReactNode;
}

/**
 * The details of a task (U1, V32). What is set stands as a row with a sign, its name and its
 * value. People, due date and priority always have a row: they change most often. What else is
 * empty waits behind one button, "Mehr hinzufügen" (V69), and opens into small buttons with a
 * plus. Each row and each button opens its popup: a calendar, a list to choose from, or a
 * short form.
 *
 * Readers see the rows of what is set and nothing to press, with two exceptions: the reminders
 * are their own, and the row of a repetition leads to the next task of the series.
 */
export function TaskDetailRows({ task, canEdit }: { task: TaskDetails; canEdit: boolean }) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const today = useToday();
  const reminders = useReminders(task.id);
  const reminderCount = reminders.data?.length ?? 0;
  const ownFields = useProjectFields(task.projectId);
  const furtherFields = useQueries({
    queries: (task.alsoIn ?? []).map((place) => ({
      queryKey: fieldsKey(place.id),
      queryFn: () => api<ProjectFieldInfo[]>(`/projects/${place.id}/fields`),
    })),
  });
  const details: Detail[] = [];
  const look = (set: boolean) => (set ? DETAIL_ROW : DETAIL_ADD);

  // The people: always a row.
  const people = t("tasks.assignees.heading");
  details.push({
    key: "assignees",
    set: true,
    node: canEdit ? (
      <DetailPopup
        icon={UserIcon}
        label={people}
        addLabel={people}
        set
        value={<AssigneeSummary task={task} />}
      >
        <AssigneeEditor task={task} />
      </DetailPopup>
    ) : (
      <DetailLine icon={UserIcon} label={people}>
        <AssigneeSummary task={task} />
      </DetailLine>
    ),
  });

  // The further projects the task stands in (A17), right below the people.
  const placed = (task.alsoIn?.length ?? 0) > 0;
  if (canEdit || placed) {
    details.push({
      key: "also-in",
      set: placed,
      node: <AlsoInDetail task={task} canEdit={canEdit} />,
    });
  }

  // A milestone (C14): a row that says so. It is a point in time, so it has no start.
  if (task.milestone) {
    details.push({
      key: "milestone",
      set: true,
      node: (
        <DetailLine icon={DiamondIcon} label={t("tasks.milestone.label")}>
          {t("tasks.milestone.value")}
        </DetailLine>
      ),
    });
  }

  // The start (A3): a day, before the due date. The row itself is the date field.
  const startLabel = t("tasks.start.heading");
  const startDay = (day: string) => (day ? describeDay(day, "", today, i18n.language, t) : "");
  if (task.milestone) {
    // No start for a milestone.
  } else if (canEdit) {
    const hasStart = task.startDate != null;
    details.push({
      key: "start",
      set: hasStart,
      node: (
        <StartForm
          task={task}
          className={look(hasStart)}
          face={(shown) =>
            hasStart ? (
              <RowFace icon={CalendarArrowRightIcon} label={startLabel}>
                <span className="text-foreground">{startDay(shown)}</span>
              </RowFace>
            ) : (
              <AddFace label={startLabel} />
            )
          }
        />
      ),
    });
  } else if (task.startDate) {
    details.push({
      key: "start",
      set: true,
      node: (
        <DetailLine icon={CalendarArrowRightIcon} label={startLabel}>
          {startDay(task.startDate)}
        </DetailLine>
      ),
    });
  }

  // The due date: the row itself is the date field.
  const due = t("tasks.due.heading");
  const hasDue = task.dueDate !== null;
  if (canEdit) {
    details.push({
      key: "due",
      set: true,
      node: (
        <DueForm
          task={task}
          className={DETAIL_ROW}
          face={(shown) => (
            <RowFace icon={CalendarIcon} label={due}>
              {hasDue ? (
                <DueValue task={task} date={shown.date} time={shown.time} />
              ) : (
                <span className="text-muted-foreground">{t("tasks.due.none")}</span>
              )}
            </RowFace>
          )}
        />
      ),
    });
  } else if (hasDue) {
    details.push({
      key: "due",
      set: true,
      node: (
        <DetailLine icon={CalendarIcon} label={due}>
          <DueValue
            task={task}
            date={dueDay(task, user.timezone) ?? ""}
            time={task.dueAt ? timeInZone(new Date(task.dueAt), user.timezone) : ""}
          />
        </DetailLine>
      ),
    });
  }

  // The hard deadline (A20): "muss fertig sein bis", whatever the due date says.
  const deadlineLabel = t("tasks.deadline.heading");
  const deadlineValue = (shown: string) => {
    const missed = deadlineState({ ...task, deadline: shown }, today) === "missed";
    return (
      <span className={missed ? "font-semibold text-destructive" : "text-foreground"}>
        {startDay(shown)}
        {missed ? `, ${t("tasks.deadline.missedShort")}` : null}
      </span>
    );
  };
  const hasDeadline = task.deadline != null;
  const dueNow = dueDay(task, user.timezone);
  // Allowed, but worth a word: the plan does not keep the deadline.
  const dueTooLate =
    !task.done && task.deadline != null && dueNow !== null && dueNow > task.deadline;
  const deadlineHint = dueTooLate ? (
    <p className="px-2 pb-1 text-sm text-muted-foreground">{t("tasks.deadline.dueAfter")}</p>
  ) : null;
  if (canEdit) {
    details.push({
      key: "deadline",
      set: hasDeadline,
      node: (
        <>
          <DeadlineForm
            task={task}
            className={look(hasDeadline)}
            face={(shown) =>
              hasDeadline ? (
                <RowFace icon={HourglassIcon} label={deadlineLabel}>
                  {deadlineValue(shown)}
                </RowFace>
              ) : (
                <AddFace label={deadlineLabel} />
              )
            }
          />
          {deadlineHint}
        </>
      ),
    });
  } else if (task.deadline) {
    details.push({
      key: "deadline",
      set: true,
      node: (
        <>
          <DetailLine icon={HourglassIcon} label={deadlineLabel}>
            {deadlineValue(task.deadline)}
          </DetailLine>
          {deadlineHint}
        </>
      ),
    });
  }

  // The labels.
  const labels = t("tasks.labels.heading");
  const hasLabels = task.labels.length > 0;
  const chips = (
    <span className="flex flex-wrap gap-1.5">
      {task.labels.map((label) => (
        <LabelChip key={label.id} label={label} />
      ))}
    </span>
  );
  if (canEdit) {
    details.push({
      key: "labels",
      set: hasLabels,
      node: (
        <DetailPopup
          icon={TagIcon}
          label={labels}
          addLabel={t("tasks.detailAdd.labels")}
          set={hasLabels}
          value={chips}
        >
          <TaskLabels task={task} />
        </DetailPopup>
      ),
    });
  } else if (hasLabels) {
    details.push({
      key: "labels",
      set: true,
      node: (
        <DetailLine icon={TagIcon} label={labels}>
          {chips}
        </DetailLine>
      ),
    });
  }

  // The priority: the row itself is the select.
  const priority = t("tasks.priority.label");
  const hasPriority = task.priority !== "NONE";
  if (canEdit) {
    details.push({
      key: "priority",
      set: true,
      node: (
        <PriorityField
          task={task}
          className={DETAIL_ROW}
          face={(shown) => (
            <RowFace icon={FlagIcon} label={priority}>
              <span className={hasPriority ? undefined : "text-muted-foreground"}>{shown}</span>
            </RowFace>
          )}
        />
      ),
    });
  } else if (hasPriority) {
    details.push({
      key: "priority",
      set: true,
      node: (
        <DetailLine icon={FlagIcon} label={priority}>
          {t(`tasks.priority.${task.priority}`)}
        </DetailLine>
      ),
    });
  }

  // The progress (A18): a row once it says something, set by hand or from the checklist.
  const progress = t("tasks.progress.label");
  const hasProgress = task.progressSet === true || (task.progress ?? 0) > 0;
  const progressText = t("tasks.progress.percent", { value: task.progress ?? 0 });
  if (canEdit) {
    details.push({
      key: "progress",
      set: hasProgress,
      node: (
        <ProgressField
          task={task}
          className={look(hasProgress)}
          face={(shown) =>
            hasProgress ? (
              <RowFace icon={GaugeIcon} label={progress}>
                {shown}
              </RowFace>
            ) : (
              <AddFace label={progress} />
            )
          }
        />
      ),
    });
  } else if (hasProgress) {
    details.push({
      key: "progress",
      set: true,
      node: (
        <DetailLine icon={GaugeIcon} label={progress}>
          {task.progressSet
            ? progressText
            : t("tasks.progress.auto", { value: task.progress ?? 0 })}
        </DetailLine>
      ),
    });
  }

  // The time (A16): the estimate and the time spent; readers see it once there is something.
  const hasTime = (task.estimateMinutes ?? null) !== null || (task.loggedMinutes ?? 0) > 0;
  if (canEdit || hasTime) {
    details.push({
      key: "time",
      set: hasTime,
      node: <TimeDetail task={task} canEdit={canEdit} />,
    });
  }

  // Own fields of the project (A15): a row each; readers see those with a value. Then those of
  // the further projects (A17), named with their project.
  const fields = [
    ...(ownFields.data ?? []),
    ...(task.alsoIn ?? []).flatMap((place, index) =>
      (furtherFields[index]?.data ?? []).map((field) => ({
        ...field,
        name: t("tasks.alsoIn.fieldOf", { field: field.name, project: place.name }),
      })),
    ),
  ];
  for (const field of fields) {
    const set = task.fields?.[field.id] !== undefined;
    if (!canEdit && !set) continue;
    details.push({
      key: `field-${field.id}`,
      set,
      node: <OwnFieldDetail task={task} field={field} canEdit={canEdit} />,
    });
  }

  // The repetition. Checked off, the rule has moved on to the next task of the series: the
  // row says so, and its popup leads there, also for readers.
  const recurrence = t("tasks.recurrence.heading");
  const hasRecurrence = task.recurrence !== null || task.nextTask !== null;
  if (canEdit || hasRecurrence) {
    details.push({
      key: "recurrence",
      set: hasRecurrence,
      node: (
        <DetailPopup
          icon={RepeatIcon}
          label={recurrence}
          addLabel={recurrence}
          set={hasRecurrence}
          // Saved or removed: the form would be built anew under the keyboard. The popup
          // closes instead and the row says what is stored.
          closeWhen={JSON.stringify(task.recurrence)}
          value={
            task.recurrence
              ? describeRecurrence(t, task.recurrence, i18n.language)
              : task.nextTask?.dueDate
                ? t("tasks.recurrence.nextDue", {
                    date: formatDay(task.nextTask.dueDate, i18n.language),
                  })
                : t("tasks.recurrence.next")
          }
        >
          {/* The form starts from the stored rule; a changed due date offers other details. */}
          <RecurrenceForm
            key={`${task.dueDate ?? ""}|${JSON.stringify(task.recurrence)}`}
            task={task}
            canEdit={canEdit}
          />
        </DetailPopup>
      ),
    });
  }

  // The reminders: they belong to the person who reads, so everybody has them. In an
  // archived project nothing new is planned: there only what is set has a row.
  const hasReminders = reminderCount > 0;
  if (hasReminders || !task.projectArchived) {
    details.push({
      key: "reminders",
      set: hasReminders,
      node: (
        <DetailPopup
          icon={BellIcon}
          label={t("tasks.reminders.heading")}
          addLabel={t("tasks.detailAdd.reminders")}
          set={hasReminders}
          value={t("tasks.reminders.count", { count: reminderCount })}
        >
          <Reminders task={task} />
        </DetailPopup>
      ),
    });
  }

  // The customer: the one of the project counts as set, and says where it comes from.
  const customer = t("tasks.customer.heading");
  const hasCustomer = task.customer !== null;
  const inherited = task.customerInherited ? (
    <span className="text-muted-foreground">{t("tasks.customer.fromProject")}</span>
  ) : null;
  if (canEdit) {
    details.push({
      key: "customer",
      set: hasCustomer,
      node: (
        <CustomerField
          task={task}
          className={look(hasCustomer)}
          face={(shown) =>
            hasCustomer ? (
              <RowFace icon={BuildingIcon} label={customer}>
                {shown} {inherited}
              </RowFace>
            ) : (
              <AddFace label={customer} />
            )
          }
        />
      ),
    });
  } else if (hasCustomer) {
    details.push({
      key: "customer",
      set: true,
      node: (
        <DetailLine icon={BuildingIcon} label={customer}>
          {task.customer.name} {inherited}
        </DetailLine>
      ),
    });
  }

  // Rows first, then the buttons, each in the order above. The order on the page is the order
  // of the keyboard.
  const rows = details.filter((entry) => entry.set);
  const empty = details.filter((entry) => !entry.set);
  // One or two need no button in front of them.
  const [more, setMore] = useState(false);
  const folded = empty.length > 2;
  const ordered = [...rows, ...(folded && !more ? [] : empty)];
  const order = ordered.map((entry) => `${entry.key}:${String(entry.set)}`).join(" ");

  // A detail changes its place when it gets a value or loses it: the button becomes a row
  // further up. The control that had the focus is moved with it and loses the focus on the
  // way; it gets it back here. Somebody who went on to something else keeps their place.
  const area = useRef<HTMLElement>(null);
  const focused = useRef<string | null>(null);
  // Native listeners: the area is no control itself.
  useEffect(() => {
    const within = area.current;
    if (!within) return;
    const onFocus = (event: FocusEvent) => {
      const detail = event.target instanceof Element ? event.target.closest("[data-detail]") : null;
      focused.current = detail?.getAttribute("data-detail") ?? null;
    };
    const onBlur = (event: FocusEvent) => {
      // The focus went on to something else on purpose: nothing to bring back.
      if (event.relatedTarget instanceof Node) focused.current = null;
    };
    within.addEventListener("focusin", onFocus);
    within.addEventListener("focusout", onBlur);
    return () => {
      within.removeEventListener("focusin", onFocus);
      within.removeEventListener("focusout", onBlur);
    };
  }, []);
  useEffect(() => {
    const key = focused.current;
    const within = area.current;
    if (!key || !within) return;
    const active = document.activeElement;
    if (active && within.contains(active)) return;
    // Lost: the page itself has it, or the panel, which takes it when its control vanishes.
    if (!active || active === document.body || active.getAttribute("role") === "dialog") {
      const control = within.querySelector<HTMLElement>(`[data-detail="${key}"] button`);
      if (control) control.focus();
      // Emptied just now, and its button is folded away: unfolded, the next round finds it.
      else setMore(true);
    }
  }, [order]);

  const place = (entry: Detail) => (
    <div
      key={entry.key}
      data-detail={entry.key}
      data-detail-set={entry.set}
      className={entry.set ? "flex basis-full flex-col" : "mt-2 ml-2 flex max-w-full flex-col"}
    >
      {entry.node}
    </div>
  );

  const unfold = folded ? (
    <Button
      key="more"
      variant="plain"
      tone="quiet"
      className="mt-1 self-start"
      aria-expanded={more}
      data-detail-more
      onClick={() => {
        setMore(!more);
      }}
    >
      <PlusIcon aria-hidden="true" className="size-4" />
      {t("tasks.detailAdd.more")}
      <ChevronDownIcon
        aria-hidden="true"
        className={cn("size-4 transition-transform", more && "rotate-180")}
      />
    </Button>
  ) : null;

  return (
    <section
      ref={area}
      aria-label={t("tasks.details")}
      // Rows reach 8 px beyond the text on both sides, so their text stands on the axis.
      className="-mx-2 flex flex-wrap items-start"
    >
      {/*
        One list: a detail that becomes a row keeps its place in the tree, and with it its
        open popup.
      */}
      {[...rows.map(place), unfold, ...(folded && !more ? [] : empty.map(place))]}
    </section>
  );
}
