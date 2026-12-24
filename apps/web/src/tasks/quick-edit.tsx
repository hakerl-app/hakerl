import {
  addDays,
  dueDay,
  isoWeekday,
  TASK_PRIORITIES,
  type TaskSummary,
  timeInZone,
  type UpdateTaskRequest,
} from "@hakerl/shared";
import { SlidersHorizontalIcon, SunIcon } from "lucide-react";
import { type SyntheticEvent, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Popup } from "@/components/ui/popup";
import { Select } from "@/components/ui/select";
import { usePendingChoice } from "@/lib/use-pending-choice";
import { useToday } from "@/lib/use-today";
import { cn } from "@/lib/utils";
import { useMyDayToggle } from "@/my-day/use-my-day-toggle";

import { dueChanges } from "./due-changes";
import { useBoard, useUpdateTask } from "./queries";
import { StarButton } from "./star-button";
import { AssigneeEditor } from "./task-fields";

/** The Monday after this day. */
const nextMonday = (today: string) => addDays(today, 8 - isoWeekday(today));

const stop = (event: SyntheticEvent) => {
  event.stopPropagation();
};

/**
 * "Schnell ändern" (V68): one button on a card or in a row, and behind it, in one window, what
 * changes most often: due date, priority, column, star and people. Every choice saves at once;
 * the window stays open for the next one. The task itself does not have to be opened.
 */
export function QuickEditButton({ task, className }: { task: TaskSummary; className?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    // What happens in the window is not for the card behind it: React hands the events of the
    // window on to it, and the card would take a press for the start of a drag.
    <span
      // It only keeps events to itself; what can be pressed is the button in it.
      role="presentation"
      className={cn("flex shrink-0", className)}
      onPointerDown={stop}
      onMouseDown={stop}
      onTouchStart={stop}
      onKeyDown={stop}
    >
      <Popup
        open={open}
        onOpenChange={setOpen}
        align="end"
        label={t("quickEdit.title", { title: task.title })}
        title={t("quickEdit.button")}
        className="gap-4 [--popup-pad:0.75rem] md:w-88"
        trigger={
          <Button
            type="button"
            variant="icon"
            data-quick-edit
            aria-label={t("quickEdit.title", { title: task.title })}
            title={t("quickEdit.button")}
            aria-haspopup="dialog"
            aria-expanded={open}
          >
            <SlidersHorizontalIcon aria-hidden="true" />
          </Button>
        }
      >
        <QuickEditFields task={task} />
      </Popup>
    </span>
  );
}

/** The same window as a sheet, opened from the menu of a row on a phone. */
export function QuickEditSheet({
  task,
  onClose,
  returnFocus,
}: {
  task: TaskSummary;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  return (
    <Popup
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      label={t("quickEdit.title", { title: task.title })}
      returnFocus={returnFocus}
      title={t("quickEdit.button")}
      className="gap-4 [--popup-pad:1rem]"
    >
      <QuickEditFields task={task} />
    </Popup>
  );
}

function QuickEditFields({ task }: { task: TaskSummary }) {
  const { t } = useTranslation();
  const user = useUser();
  const today = useToday();
  const myDay = useMyDayToggle(task);
  const update = useUpdateTask(task.id);
  const columnId = useId();
  const time = task.dueAt ? timeInZone(new Date(task.dueAt), user.timezone) : "";
  const due = usePendingChoice({ date: dueDay(task, user.timezone) ?? "", time });
  const priority = usePendingChoice(task.priority);
  const starred = usePendingChoice(task.starred);
  const column = usePendingChoice(task.columnId);
  const columns = useBoard(task.projectId).data?.columns ?? [];
  const save = (changes: UpdateTaskRequest, settle: () => void) => {
    update.mutate({ id: task.id, changes }, { onSettled: settle });
  };
  const setDue = (date: string, at: string) => {
    const next = date === "" ? null : { date, time: at === "" ? null : at };
    save(dueChanges(task, next, user.timezone), due.choose({ date, time: date === "" ? "" : at }));
  };
  // Another column or day can move the card to another place on the page, and this window goes
  // with the old one. The keyboard then goes on at the same button of the card.
  useEffect(
    () => () => {
      window.setTimeout(() => {
        if (document.activeElement !== document.body) return;
        document
          .querySelector<HTMLElement>(
            `[data-task-row="${task.id}"] :is([data-quick-edit], [data-row-menu])`,
          )
          ?.focus();
      }, 50);
    },
    [task.id],
  );
  const days = [
    { date: today, label: t("quickEdit.today") },
    { date: addDays(today, 1), label: t("quickEdit.tomorrow") },
    { date: nextMonday(today), label: t("quickEdit.nextWeek") },
  ];
  return (
    <>
      {/* What it is about; the window may cover the card. */}
      <div className="flex shrink-0 items-start gap-2">
        <p aria-hidden="true" className="line-clamp-2 flex-1 py-1.5 font-semibold break-words">
          {task.title}
        </p>
        <StarButton
          title={task.title}
          starred={starred.value}
          onToggle={(next) => {
            save({ starred: next }, starred.choose(next));
          }}
        />
      </div>
      <FormError
        message={
          (update.error ?? myDay.failure) ? errorMessage(t, update.error ?? myDay.failure) : null
        }
      />
      <div role="group" aria-label={t("tasks.due.heading")} className="flex flex-col gap-2">
        <p aria-hidden="true" className="field-label">
          {t("tasks.due.heading")}
        </p>
        <div className="flex flex-wrap gap-2">
          {days.map((day) => (
            <Button
              key={day.label}
              type="button"
              variant="secondary"
              // The chosen day also stands in words in the field below.
              className="aria-pressed:bg-secondary aria-pressed:text-accent-foreground aria-pressed:inset-ring-primary"
              aria-pressed={due.value.date === day.date}
              onClick={() => {
                setDue(day.date, due.value.time);
              }}
            >
              {day.label}
            </Button>
          ))}
        </div>
        <DateField
          aria-label={t("quickEdit.otherDay")}
          placeholder={t("quickEdit.otherDay")}
          value={due.value.date}
          time={due.value.time}
          onChange={setDue}
        />
      </div>
      {/* How a task gets on the list of today (B1, V71): named like the button in the task. */}
      {myDay.available ? (
        <Button
          type="button"
          variant="secondary"
          className="self-start aria-pressed:bg-secondary aria-pressed:text-accent-foreground aria-pressed:inset-ring-primary"
          aria-pressed={myDay.planned}
          onClick={() => {
            if (!myDay.pending) myDay.toggle();
          }}
        >
          <SunIcon aria-hidden="true" />
          {t(myDay.planned ? "myDay.onList" : "myDay.addTask")}
        </Button>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <p aria-hidden="true" className="field-label">
          {t("tasks.priority.label")}
        </p>
        <Segmented
          name={`prio-${task.id}`}
          aria-label={t("tasks.priority.label")}
          className="flex w-full"
          value={priority.value}
          onValueChange={(next) => {
            save({ priority: next }, priority.choose(next));
          }}
          options={TASK_PRIORITIES.map((value) => ({
            value,
            label: t(`tasks.priority.${value}`),
          }))}
        />
      </div>
      {/* On a board: another column without dragging. */}
      {columns.length > 1 ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={columnId} className="field-label">
            {t("quickEdit.column")}
          </label>
          <Select
            id={columnId}
            value={column.value}
            onValueChange={(next) => {
              if (next !== column.value) save({ columnId: next }, column.choose(next));
            }}
            options={columns.map((entry) => ({ value: entry.id, label: entry.name }))}
          />
        </div>
      ) : null}
      <div role="group" aria-label={t("tasks.assignees.heading")} className="flex flex-col gap-1.5">
        <p aria-hidden="true" className="field-label">
          {t("tasks.assignees.heading")}
        </p>
        <AssigneeEditor task={task} plain />
      </div>
    </>
  );
}
