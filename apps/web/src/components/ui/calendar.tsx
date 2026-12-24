import { addDays, clampedDay, formatDay, isoWeekday, parseDay, shiftMonth } from "@hakerl/shared";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

import { Button } from "./button";

interface CalendarProps {
  /** The chosen day ("YYYY-MM-DD"), or "" when none is chosen. */
  value: string;
  /** Today, for the user. */
  today: string;
  /** The first day that may be chosen; earlier days are shown but switched off. */
  min?: string | undefined;
  /** The last day that may be chosen; later days are shown but switched off. */
  max?: string | undefined;
  onSelect: (day: string) => void;
}

const WEEK = [0, 1, 2, 3, 4, 5, 6] as const;
/** A Monday: the names of the weekdays are read off its week. */
const MONDAY = "2026-01-05";
const utc = (day: string) => new Date(`${day}T00:00:00.000Z`);

/**
 * One month as a grid of days (design guide, "Gestaltung 2": "Datum"). Weeks start on Monday.
 * Today is outlined, the chosen day is filled. Keyboard: the arrow keys walk through the days,
 * Home and End go to the ends of the week, Page Up and Page Down through the months (with
 * Shift through the years), Enter chooses.
 */
export function Calendar({ value, today, min, max, onSelect }: CalendarProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const titleId = useId();
  const grid = useRef<HTMLDivElement>(null);
  // The keyboard never stands on a day that cannot be chosen.
  const allowed = (day: string) =>
    min !== undefined && day < min ? min : max !== undefined && day > max ? max : day;
  /** The day the keyboard stands on; the month shown is its month. */
  const [cursor, setCursor] = useState(() => allowed(value || today));
  // A day chosen from outside (a quick pick) shows its month. The calendar is not built anew
  // for it: the day that has the focus keeps it.
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    if (value) setCursor(allowed(value));
  }
  /** Set when a key moved the cursor: the focus follows to the new day. */
  const follow = useRef(false);
  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-date="${cursor}"]`)?.focus();
  }, [cursor]);

  const { year, month, day: dayOfMonth } = parseDay(cursor);
  const first = formatDay(year, month, 1);
  // Six weeks hold every month.
  const start = addDays(first, 1 - isoWeekday(first));
  const weeks = Array.from({ length: 6 }, (_, week) =>
    WEEK.map((weekday) => addDays(start, week * 7 + weekday)),
  );
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  const monthTitle = format({ month: "long", year: "numeric" }).format(utc(first));
  const dayName = format({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const shortWeekday = format({ weekday: "short" });
  const longWeekday = format({ weekday: "long" });

  const byMonths = (months: number) => {
    const next = shiftMonth(cursor, months);
    return clampedDay(next.year, next.month, dayOfMonth);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const weekday = isoWeekday(cursor);
    const targets: Record<string, string> = {
      ArrowLeft: addDays(cursor, -1),
      ArrowRight: addDays(cursor, 1),
      ArrowUp: addDays(cursor, -7),
      ArrowDown: addDays(cursor, 7),
      Home: addDays(cursor, 1 - weekday),
      End: addDays(cursor, 7 - weekday),
      PageUp: byMonths(event.shiftKey ? -12 : -1),
      PageDown: byMonths(event.shiftKey ? 12 : 1),
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    follow.current = true;
    setCursor(allowed(target));
  };

  return (
    <div className="flex flex-col">
      <div className="flex items-center pl-2.5">
        <span id={titleId} aria-live="polite" className="font-semibold">
          {monthTitle}
        </span>
        <span className="ml-auto flex">
          <Button
            type="button"
            variant="icon"
            aria-label={t("date.previousMonth")}
            onClick={() => {
              setCursor(allowed(byMonths(-1)));
            }}
          >
            <ChevronLeftIcon aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="icon"
            aria-label={t("date.nextMonth")}
            onClick={() => {
              setCursor(allowed(byMonths(1)));
            }}
          >
            <ChevronRightIcon aria-hidden="true" />
          </Button>
        </span>
      </div>
      {/*
        The keys are handled once for all days. The focus is on the day buttons inside; the
        grid itself takes none.
      */}
      {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus */}
      <div
        ref={grid}
        role="grid"
        aria-labelledby={titleId}
        data-month={first.slice(0, 7)}
        className="mx-auto flex flex-col max-md:w-full"
        onKeyDown={onKeyDown}
      >
        <div role="row" className="grid grid-cols-7">
          {WEEK.map((weekday) => {
            const sample = utc(addDays(MONDAY, weekday));
            return (
              <span
                key={weekday}
                role="columnheader"
                aria-label={longWeekday.format(sample)}
                className="w-10 py-1 text-center text-xs font-semibold text-muted-foreground max-md:w-auto"
              >
                {shortWeekday.format(sample).replace(/\.$/, "")}
              </span>
            );
          })}
        </div>
        {weeks.map((week) => (
          <div key={week[0]} role="row" className="grid grid-cols-7">
            {week.map((day) => {
              const selected = day === value;
              const off = (min !== undefined && day < min) || (max !== undefined && day > max);
              return (
                <div key={day} role="gridcell" aria-selected={selected}>
                  <button
                    type="button"
                    data-date={day}
                    // One day takes the Tab key; the arrow keys reach the others.
                    tabIndex={day === cursor ? 0 : -1}
                    aria-label={dayName.format(utc(day))}
                    aria-current={day === today ? "date" : undefined}
                    disabled={off}
                    className={cn(
                      // 40 px to see, 44 px to touch: the ::before reaches beyond the form.
                      "group relative grid size-10 place-items-center text-sm outline-none before:absolute before:inset-x-0 before:-inset-y-0.5 max-md:h-11 max-md:w-full",
                      (off || parseDay(day).month !== month) && "text-muted-foreground",
                      off && "cursor-not-allowed line-through",
                    )}
                    onClick={() => {
                      onSelect(day);
                    }}
                  >
                    <span
                      className={cn(
                        "grid size-8 place-items-center rounded-full transition-colors duration-(--dur-state) group-enabled:group-hover:bg-well group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-primary",
                        day === today &&
                          "font-semibold text-secondary-foreground inset-ring-[1.5px] inset-ring-primary",
                        selected &&
                          "bg-primary font-semibold text-primary-foreground group-hover:bg-primary",
                      )}
                    >
                      {parseDay(day).day}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
