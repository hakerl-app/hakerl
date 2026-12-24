import { addDays, isoWeekday } from "@hakerl/shared";
import { CalendarIcon, ClockIcon, XIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { describeDay, parseTime } from "@/lib/day-text";
import { useToday } from "@/lib/use-today";
import { cn } from "@/lib/utils";

import { Button } from "./button";
import { Calendar } from "./calendar";
import { Input } from "./input";
import { Popup } from "./popup";

type TriggerProps = Omit<ComponentProps<"button">, "value" | "onChange" | "type" | "role">;

interface DateFieldProps extends TriggerProps {
  /** The day ("YYYY-MM-DD"), or "" when none is set. */
  value: string;
  /**
   * The time of day ("HH:MM"), or "" for none. Given, the popup offers a time; left out, the
   * field is a day and nothing else.
   */
  time?: string;
  /**
   * For a moment that needs both, like a reminder: the field for the time is there from the
   * start and cannot be closed.
   */
  timeRequired?: boolean;
  /** The first day that may be chosen. */
  min?: string | undefined;
  /** The last day that may be chosen. */
  max?: string | undefined;
  /** Called with the day and the time. Both are "" after "Entfernen". */
  onChange: (date: string, time: string) => void;
  /** Whether "Entfernen" is offered while a day is set (default: yes). */
  clearable?: boolean;
  /** Shown while no day is set. */
  placeholder?: string;
  /** Name of the popup for screen readers. */
  popupLabel?: string;
  /**
   * What the trigger shows instead of the sign and the day in words, e.g. a row with the name
   * of a detail and its value. With it the trigger has no look of its own: `className` gives
   * it one, and it needs a name (`aria-label`).
   */
  face?: ReactNode;
}

const PILL =
  "relative inline-flex h-7 items-center rounded-full px-2.5 text-sm font-medium inset-ring inset-ring-border transition-colors duration-(--dur-state) before:absolute before:inset-x-0 before:-inset-y-2 hover:bg-well";

/** Sends the keyboard to the day the calendar starts on when the popup opens. */
function focusDay(event: Event) {
  const popup = event.currentTarget as HTMLElement | null;
  const day = popup?.querySelector<HTMLElement>('[data-date][tabindex="0"]');
  if (day) {
    event.preventDefault();
    day.focus();
  }
}

/**
 * The date (design guide, "Gestaltung 2"): a button in the form of a field that shows the day
 * in words. It opens a popup with "Heute", "Morgen", "Nächste Woche" and the month. With a
 * time, "Uhrzeit hinzufügen" opens a field for hour and minute. "Entfernen" clears the date.
 * There is no date or time field of the browser anywhere in the interface.
 */
export function DateField({
  value,
  time,
  timeRequired = false,
  min,
  max,
  onChange,
  clearable = true,
  placeholder,
  popupLabel,
  face,
  className,
  ...props
}: DateFieldProps) {
  const { t, i18n } = useTranslation();
  const today = useToday();
  const popupId = useId();
  const timeId = useId();
  const addTimeId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const withTime = time !== undefined;
  /** What stands in the field for the time while it is shown; null while it is closed. */
  const [timeText, setTimeText] = useState<string | null>(null);
  const [timeInvalid, setTimeInvalid] = useState(false);
  const timeShown = withTime && timeText !== null;
  // "Uhrzeit hinzufügen" and "Uhrzeit entfernen" go away when they are pressed: the keyboard
  // goes on to what takes their place, the field for the time or the button to add one.
  const [focusNext, setFocusNext] = useState<"time" | "add" | null>(null);
  useEffect(() => {
    if (focusNext === null) return;
    document.getElementById(focusNext === "time" ? timeId : addTimeId)?.focus();
  }, [focusNext, timeId, addTimeId]);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      // A time that is set is shown at once; without one the field waits behind its button,
      // unless the moment needs a time.
      setTimeText(time === undefined || (time === "" && !timeRequired) ? null : time);
      setTimeInvalid(false);
      setFocusNext(null);
    }
  };
  const choose = (day: string) => {
    // The same day again is no change.
    if (day !== value) onChange(day, time ?? "");
    // With the field for the time open the popup stays: the time may still follow.
    if (!timeShown) setOpen(false);
  };
  /** Takes the typed time over; false when the text is no time. */
  const commitTime = (): boolean => {
    if (timeText === null) return true;
    if (timeText.trim() === "") {
      if (time) onChange(value, "");
      return true;
    }
    const parsed = parseTime(timeText);
    if (parsed === null) {
      setTimeInvalid(true);
      return false;
    }
    setTimeText(parsed);
    if (parsed !== time) onChange(value, parsed);
    return true;
  };

  const quick = (
    [
      [t("date.today"), today],
      [t("date.tomorrow"), addDays(today, 1)],
      // The Monday of the week after this one.
      [t("date.nextWeek"), addDays(today, 8 - isoWeekday(today))],
    ] as const
  )
    // A day outside the days that may be chosen is not offered here either.
    .filter(([, day]) => (min === undefined || day >= min) && (max === undefined || day <= max));

  return (
    <Popup
      open={open}
      onOpenChange={onOpenChange}
      id={popupId}
      label={popupLabel ?? t("date.dialog")}
      onOpenAutoFocus={focusDay}
      // A click outside takes a typed time over. A text that is no time keeps the popup open
      // with its message; Escape gives it up.
      onInteractOutside={(event) => {
        if (!commitTime()) event.preventDefault();
      }}
      trigger={
        <button
          type="button"
          role="combobox"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={popupId}
          data-value={value}
          data-time={time ?? ""}
          className={cn(face ? null : "field flex w-full items-center gap-2 text-left", className)}
          {...props}
        >
          {face ?? (
            <>
              <CalendarIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className={cn("min-w-0 flex-1 truncate", !value && "text-muted-foreground")}>
                {value
                  ? describeDay(value, time ?? "", today, i18n.language, t)
                  : (placeholder ?? t("date.choose"))}
              </span>
            </>
          )}
        </button>
      }
    >
      <div className="flex w-73 max-w-full flex-col max-md:w-full">
        <div className="flex flex-wrap gap-1.5 px-1.5 pt-1 pb-2">
          {quick.map(([label, day]) => (
            <button
              key={label}
              type="button"
              className={PILL}
              onClick={() => {
                choose(day);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <Calendar value={value} today={today} min={min} max={max} onSelect={choose} />
        {withTime && (value || timeRequired) ? (
          timeShown ? (
            <div className="flex flex-col gap-1 px-1.5 pt-2">
              <div className="flex items-center gap-2">
                <label htmlFor={timeId} className="field-label">
                  {t("date.time")}
                </label>
                <Input
                  id={timeId}
                  className="w-24"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="14:00"
                  aria-invalid={timeInvalid}
                  aria-describedby={timeInvalid ? errorId : undefined}
                  value={timeText}
                  onChange={(event) => {
                    setTimeText(event.target.value);
                    setTimeInvalid(false);
                  }}
                  onBlur={commitTime}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    if (commitTime()) setOpen(false);
                  }}
                />
                {timeRequired ? null : (
                  <Button
                    type="button"
                    variant="icon"
                    className="ml-auto"
                    aria-label={t("date.removeTime")}
                    onClick={() => {
                      setTimeText(null);
                      setTimeInvalid(false);
                      setFocusNext("add");
                      if (time) onChange(value, "");
                    }}
                  >
                    <XIcon aria-hidden="true" />
                  </Button>
                )}
              </div>
              {timeInvalid ? (
                <p id={errorId} role="alert" className="text-sm text-destructive">
                  {t("date.timeInvalid")}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="flex px-0.5 pt-1">
              <Button
                id={addTimeId}
                type="button"
                variant="plain"
                onClick={() => {
                  setTimeText("");
                  setFocusNext("time");
                }}
              >
                <ClockIcon aria-hidden="true" />
                {t("date.addTime")}
              </Button>
            </div>
          )
        ) : null}
        {value && clearable ? (
          <>
            <div className="mx-1 mt-1.5 border-t" />
            <div className="flex justify-end px-0.5 pt-1">
              <Button
                type="button"
                variant="plain"
                tone="danger"
                onClick={() => {
                  onChange("", "");
                  setOpen(false);
                }}
              >
                {t("date.remove")}
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </Popup>
  );
}
