import type { ReminderInfo, TaskDetails } from "@hakerl/shared";
import { PlusIcon, XIcon } from "lucide-react";
import { type SyntheticEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { DateFormField } from "@/components/date-form-field";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useFocusSwap } from "@/lib/use-focus-swap";
import { Badge } from "@/routes/settings/section";

import { useReminderMutations, useReminders } from "./queries";
import { describeLead, REMINDER_LEADS } from "./reminder-text";

/**
 * The current user's own reminders on a task (A4): so long before the due date, or at a
 * fixed time on the clocks of the user's time zone. Readers may set them too: a reminder is
 * personal and changes nothing about the task.
 */
export function Reminders({ task }: { task: TaskDetails }) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const reminders = useReminders(task.id);
  const { create, remove } = useReminderMutations(task.id);
  const [lead, setLead] = useState<number>(60);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const leadId = useId();
  // The forms are closed until they are asked for (U12); the focus goes into them and back
  // to the button.
  const [adding, setAdding] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const leadField = useRef<HTMLButtonElement>(null);
  useFocusSwap(adding, leadField, opener);
  // A reminder that is being deleted, and the place of its row. When the row is gone and
  // took the focus with it, the focus goes to the row that took its place, else to the
  // button for a new reminder: it stays inside the popup.
  const list = useRef<HTMLUListElement>(null);
  const leaving = useRef<{ id: string; place: number } | null>(null);
  useEffect(() => {
    const gone = leaving.current;
    if (!gone || reminders.data?.some((reminder) => reminder.id === gone.id) !== false) return;
    leaving.current = null;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const rest = [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    (rest[Math.min(gone.place, rest.length - 1)] ?? opener.current)?.focus();
  }, [reminders.data]);
  const when = new Intl.DateTimeFormat(i18n.language, {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: user.timezone,
  });
  const failure = reminders.error ?? create.error ?? remove.error;

  /** "1 Stunde vor der Fälligkeit" or "Fester Zeitpunkt". */
  const kindOf = (reminder: ReminderInfo) =>
    reminder.kind === "RELATIVE"
      ? describeLead(t, reminder.offsetMinutes ?? 0)
      : t("tasks.reminders.fixed");
  const timeOf = (reminder: ReminderInfo) =>
    reminder.remindAt ? when.format(new Date(reminder.remindAt)) : t("tasks.reminders.waiting");

  const onAddLead = (event: SyntheticEvent) => {
    event.preventDefault();
    create.mutate(
      { kind: "RELATIVE", offsetMinutes: lead },
      {
        onSuccess: () => {
          setAdding(false);
        },
      },
    );
  };
  const onAddFixed = (event: SyntheticEvent) => {
    event.preventDefault();
    if (!date || !time) return;
    create.mutate(
      { kind: "ABSOLUTE", at: { date, time } },
      {
        onSuccess: () => {
          setDate("");
          setTime("");
          setAdding(false);
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{t("tasks.reminders.hint")}</p>
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {reminders.data?.length === 0 ? (
        <p className="text-muted-foreground">{t("tasks.reminders.none")}</p>
      ) : null}
      <ul ref={list} className="flex flex-col">
        {reminders.data?.map((reminder, place) => (
          <li key={reminder.id} className="flex items-center gap-2 border-b">
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5">
              <span className="font-medium">{kindOf(reminder)}</span>
              <span className="text-muted-foreground">{timeOf(reminder)}</span>
              {reminder.status === "PENDING" ? null : (
                <Badge>{t(`tasks.reminders.status.${reminder.status}`)}</Badge>
              )}
            </span>
            <Button
              type="button"
              variant="icon"
              aria-label={t("tasks.reminders.deleteLabel", {
                reminder: `${kindOf(reminder)}, ${timeOf(reminder)}`,
              })}
              // Not switched off while it works: a button that is switched off drops the focus.
              aria-disabled={remove.isPending || undefined}
              onClick={() => {
                if (remove.isPending) return;
                leaving.current = { id: reminder.id, place };
                remove.mutate(reminder.id, {
                  onError: () => {
                    leaving.current = null;
                  },
                });
              }}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>

      {/* In an archived project nothing fires: no new reminders there (C5). */}
      {task.projectArchived ? null : !adding ? (
        <Button
          ref={opener}
          type="button"
          variant="secondary"
          className="self-start"
          onClick={() => {
            setAdding(true);
          }}
        >
          <PlusIcon aria-hidden="true" />
          {t("tasks.reminders.add")}
        </Button>
      ) : (
        <>
          <form className="flex flex-wrap items-end gap-2" onSubmit={onAddLead}>
            <div className="flex flex-col gap-1">
              <label htmlFor={leadId} className="field-label">
                {t("tasks.reminders.lead")}
              </label>
              <Select
                ref={leadField}
                id={leadId}
                className="w-auto min-w-44"
                value={String(lead)}
                onValueChange={(value) => {
                  setLead(Number(value));
                }}
                options={REMINDER_LEADS.map((minutes) => ({
                  value: String(minutes),
                  label: describeLead(t, minutes),
                }))}
              />
            </div>
            <Button
              type="submit"
              variant="secondary"
              aria-label={t("tasks.reminders.addLeadLabel")}
              disabled={create.isPending}
            >
              {t("tasks.reminders.addLead")}
            </Button>
          </form>
          {task.dueDate === null ? (
            <p className="text-sm text-muted-foreground">{t("tasks.reminders.noDue")}</p>
          ) : task.dueAt === null ? (
            <p className="text-sm text-muted-foreground">{t("tasks.reminders.noTime")}</p>
          ) : null}

          <form className="flex flex-wrap items-end gap-2" onSubmit={onAddFixed} noValidate>
            <div className="w-64 max-w-full">
              <DateFormField
                label={t("tasks.reminders.moment")}
                // A reminder at a fixed moment needs its time.
                timeRequired
                value={date}
                time={time}
                onChange={(nextDate, nextTime) => {
                  setDate(nextDate);
                  setTime(nextTime);
                }}
              />
            </div>
            <Button
              type="submit"
              variant="secondary"
              aria-label={t("tasks.reminders.addFixedLabel")}
              disabled={create.isPending || !date || !time}
            >
              {t("tasks.reminders.addFixed")}
            </Button>
          </form>
          <Button
            type="button"
            variant="secondary"
            className="self-start"
            onClick={() => {
              setAdding(false);
            }}
          >
            {t("common.cancel")}
          </Button>
        </>
      )}
    </div>
  );
}
