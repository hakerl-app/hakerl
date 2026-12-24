import {
  addDays,
  type CreateTimeEntryRequest,
  parseDuration,
  splitDuration,
  type TaskDetails,
  TIME_ENTRY_DAYS_BACK,
  TIME_ENTRY_MAX_MINUTES,
  TIME_NOTE_MAX,
  type TimeEntryInfo,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { ClockIcon, Trash2Icon } from "lucide-react";
import { type SyntheticEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { DateFormField } from "@/components/date-form-field";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useOfferUndo } from "@/layout/undo-context";
import { formatDuration } from "@/lib/duration";
import { useToday } from "@/lib/use-today";

import { DetailPopup } from "./detail-row";
import { useUpdateTask } from "./queries";
import { formatDay } from "./recurrence-text";

const timeKey = (taskId: string) => ["task", taskId, "time"] as const;

/** A duration as people type it back: 90 minutes as "1:30", 45 as "0:45". */
const asText = (minutes: number) => {
  const { hours, minutes: rest } = splitDuration(minutes);
  return `${String(hours)}:${String(rest).padStart(2, "0")}`;
};

/** Below the field: how to write a duration, and once it can be read, what it means. */
function durationHint(text: string, t: TFunction): string {
  const minutes = parseDuration(text);
  return minutes === null
    ? t("tasks.time.durationHint")
    : t("tasks.time.understood", { value: formatDuration(minutes, t) });
}

/** What the row of the time says: the estimate, the time spent, and whether it is over. */
function timeInWords(task: TaskDetails, t: TFunction) {
  const estimate = task.estimateMinutes ?? null;
  const logged = task.loggedMinutes ?? 0;
  const parts = [
    ...(estimate === null
      ? []
      : [t("tasks.time.estimated", { value: formatDuration(estimate, t) })]),
    ...(logged > 0 ? [t("tasks.time.logged", { value: formatDuration(logged, t) })] : []),
    ...(estimate !== null && logged > estimate ? [t("tasks.time.over")] : []),
  ];
  return parts.join(" · ");
}

/**
 * The row "Zeit" of a task (A16, spec 4.19): the estimate and the time spent in words;
 * its popup sets the estimate, takes new time and lists the entries. Readers see the row once
 * there is something, and the entries in the popup.
 */
export function TimeDetail({ task, canEdit }: { task: TaskDetails; canEdit: boolean }) {
  const { t } = useTranslation();
  const set = (task.estimateMinutes ?? null) !== null || (task.loggedMinutes ?? 0) > 0;
  return (
    <DetailPopup
      icon={ClockIcon}
      label={t("tasks.time.heading")}
      addLabel={t("tasks.time.heading")}
      set={set}
      // The first value turns the button into a row higher up: the popup closes then, and the
      // focus goes to the row, as for the other details.
      closeWhen={String(set)}
      value={timeInWords(task, t)}
    >
      {canEdit ? <EstimateForm task={task} /> : null}
      {canEdit ? <LogForm task={task} /> : null}
      <Entries task={task} canEdit={canEdit} />
    </DetailPopup>
  );
}

/** "Schätzung": a duration in words, saved with the button; "Entfernen" takes it away. */
function EstimateForm({ task }: { task: TaskDetails }) {
  const { t } = useTranslation();
  const update = useUpdateTask(task.id);
  const stored = task.estimateMinutes ?? null;
  const [text, setText] = useState(stored === null ? "" : asText(stored));
  const [unreadable, setUnreadable] = useState(false);
  const save = (estimateMinutes: number | null) => {
    update.mutate({ id: task.id, changes: { estimateMinutes } });
  };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const minutes = parseDuration(text);
    setUnreadable(minutes === null);
    if (minutes !== null) save(minutes);
  };
  return (
    <form
      aria-label={t("tasks.time.estimate")}
      className="flex flex-col gap-2"
      noValidate
      onSubmit={submit}
    >
      <FormField
        label={t("tasks.time.estimate")}
        hint={durationHint(text, t)}
        error={unreadable ? t("tasks.time.unreadable") : undefined}
        value={text}
        inputMode="text"
        autoComplete="off"
        onChange={(event) => {
          setText(event.target.value);
          setUnreadable(false);
        }}
      />
      <FormError message={update.error ? errorMessage(t, update.error) : null} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="secondary" loading={update.isPending}>
          {t("common.save")}
        </Button>
        {stored !== null ? (
          <Button
            type="button"
            variant="plain"
            tone="danger"
            onClick={() => {
              setText("");
              setUnreadable(false);
              save(null);
            }}
          >
            {t("tasks.time.removeEstimate")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** "Zeit erfassen": duration, day (today first) and a note; one entry of the user. */
function LogForm({ task }: { task: TaskDetails }) {
  const { t } = useTranslation();
  const today = useToday();
  const queryClient = useQueryClient();
  const [duration, setDuration] = useState("");
  const [day, setDay] = useState(today);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<"unreadable" | "tooLong" | null>(null);
  const log = useMutation({
    mutationFn: (body: CreateTimeEntryRequest) =>
      api<TimeEntryInfo>(`/tasks/${task.id}/time`, { method: "POST", body }),
    onSuccess: () => {
      setDuration("");
      setNote("");
    },
    onSettled: () => refreshTime(queryClient, task.id),
  });
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const minutes = parseDuration(duration);
    // More than a day is most likely meant in minutes: the message says how to write those.
    const wrong =
      minutes === null ? "unreadable" : minutes > TIME_ENTRY_MAX_MINUTES ? "tooLong" : null;
    setProblem(wrong);
    if (minutes === null || wrong) return;
    log.mutate({ minutes, day, ...(note.trim() ? { note: note.trim() } : {}) });
  };
  return (
    <form
      aria-label={t("tasks.time.log")}
      className="flex flex-col gap-2 border-t pt-3"
      noValidate
      onSubmit={submit}
    >
      <h3 className="font-semibold">{t("tasks.time.log")}</h3>
      <FormField
        label={t("tasks.time.duration")}
        hint={durationHint(duration, t)}
        error={problem ? t(`tasks.time.${problem}`) : undefined}
        value={duration}
        autoComplete="off"
        onChange={(event) => {
          setDuration(event.target.value);
          setProblem(null);
        }}
      />
      <DateFormField
        label={t("tasks.time.day")}
        value={day}
        min={addDays(today, -TIME_ENTRY_DAYS_BACK)}
        max={today}
        clearable={false}
        onChange={(date) => {
          if (date) setDay(date);
        }}
      />
      <FormField
        label={t("tasks.time.note")}
        value={note}
        maxLength={TIME_NOTE_MAX}
        autoComplete="off"
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
      <FormError message={log.error ? errorMessage(t, log.error) : null} />
      <div>
        <Button type="submit" loading={log.isPending}>
          {t("tasks.time.submit")}
        </Button>
      </div>
    </form>
  );
}

/** The entries, newest first; own ones can be deleted, with „Rückgängig“ in the notice. */
function Entries({ task, canEdit }: { task: TaskDetails; canEdit: boolean }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const offerUndo = useOfferUndo();
  const entries = useQuery({
    queryKey: timeKey(task.id),
    queryFn: () => api<TimeEntryInfo[]>(`/tasks/${task.id}/time`),
  });
  const remove = useMutation({
    mutationFn: (entry: TimeEntryInfo) =>
      api<undefined>(`/time-entries/${entry.id}`, { method: "DELETE" }),
    onSuccess: (_answer, entry) => {
      offerUndo({
        text: t("tasks.time.removed", { value: formatDuration(entry.minutes, t) }),
        undo: async () => {
          await api<TimeEntryInfo>(`/tasks/${task.id}/time`, {
            method: "POST",
            body: {
              minutes: entry.minutes,
              day: entry.day,
              ...(entry.note ? { note: entry.note } : {}),
            },
          });
          await refreshTime(queryClient, task.id);
        },
      });
    },
    onSettled: () => refreshTime(queryClient, task.id),
  });
  const list = entries.data ?? [];
  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <h3 className="font-semibold">{t("tasks.time.entries")}</h3>
      <FormError
        message={
          entries.error
            ? errorMessage(t, entries.error)
            : remove.error
              ? errorMessage(t, remove.error)
              : null
        }
      />
      {entries.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {entries.isSuccess && list.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("tasks.time.none")}</p>
      ) : null}
      {list.length > 0 ? (
        <ul aria-label={t("tasks.time.entries")} className="flex flex-col">
          {list.map((entry) => {
            const when = formatDay(entry.day, i18n.language);
            const long = formatDuration(entry.minutes, t);
            return (
              <li key={entry.id} className="flex items-center gap-2 border-b py-1 last:border-b-0">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm">
                    <span className="font-medium">{long}</span> · {when} ·{" "}
                    {entry.user?.name ?? t("common.deletedAccount")}
                  </span>
                  {entry.note ? (
                    <span className="text-sm break-words text-muted-foreground">{entry.note}</span>
                  ) : null}
                </div>
                {canEdit && entry.mine ? (
                  <Button
                    type="button"
                    variant="icon"
                    aria-label={t("tasks.time.remove", { value: long, day: when })}
                    aria-disabled={remove.isPending || undefined}
                    onClick={() => {
                      if (!remove.isPending) remove.mutate(entry);
                    }}
                  >
                    <Trash2Icon aria-hidden="true" />
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

/** After a change of the time: the entries, the task with its sum, and where it is shown. */
function refreshTime(queryClient: ReturnType<typeof useQueryClient>, taskId: string) {
  return Promise.all(
    [timeKey(taskId), ["task", taskId], ["board"], ["views"]].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );
}
