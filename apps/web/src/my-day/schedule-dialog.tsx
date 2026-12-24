import {
  MINUTES_PER_DAY,
  SCHEDULE_MAX_MINUTES,
  SCHEDULE_STEP,
  type ScheduleTaskRequest,
} from "@hakerl/shared";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { formatDuration } from "@/lib/duration";

import { clock } from "./schedule-layout";

/** The lengths on offer; one that is set already is there as well. */
const LENGTHS = [15, 30, 45, 60, 75, 90, 105, 120, 150, 180, 240, 300, 360, 480, 600, 720];

/**
 * When and how long a task of today is planned (B14): the way without dragging, for the
 * keyboard and for everybody who prefers to choose.
 */
export function ScheduleDialog({
  title,
  time,
  planned,
  pending,
  error,
  onSave,
  onClear,
  onClose,
  returnFocus,
}: {
  title: string;
  /** The time that is set, or the one suggested. */
  time: ScheduleTaskRequest;
  /** Whether the task has a time already, which can be taken away here. */
  planned: boolean;
  pending: boolean;
  error: string | null;
  onSave: (time: ScheduleTaskRequest) => void;
  onClear: () => void;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const startId = useId();
  const lengthId = useId();
  const [start, setStart] = useState(time.start);
  const [minutes, setMinutes] = useState(time.minutes);
  const longest = Math.min(SCHEDULE_MAX_MINUTES, MINUTES_PER_DAY - start);
  const length = Math.min(minutes, longest);
  const lengths = [...new Set([...LENGTHS, time.minutes, length])]
    .filter((value) => value <= longest)
    .sort((a, b) => a - b);
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("schedule.dialog")}
      description={title}
      submitLabel={t("schedule.save")}
      pending={pending}
      error={error}
      returnFocus={returnFocus}
      onSubmit={() => {
        onSave({ start, minutes: length });
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={startId} className="field-label">
            {t("schedule.start")}
          </label>
          <Select
            id={startId}
            value={String(start)}
            onValueChange={(value) => {
              setStart(Number(value));
            }}
            options={Array.from({ length: MINUTES_PER_DAY / SCHEDULE_STEP }, (_, index) => ({
              value: String(index * SCHEDULE_STEP),
              label: clock(index * SCHEDULE_STEP),
            }))}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={lengthId} className="field-label">
            {t("schedule.length")}
          </label>
          <Select
            id={lengthId}
            value={String(length)}
            onValueChange={(value) => {
              setMinutes(Number(value));
            }}
            options={lengths.map((value) => ({
              value: String(value),
              label: formatDuration(value, t),
            }))}
          />
        </div>
      </div>
      {planned ? (
        <Button
          type="button"
          variant="plain"
          tone="quiet"
          className="self-start"
          disabled={pending}
          onClick={onClear}
        >
          {t("schedule.clear")}
        </Button>
      ) : null}
    </FormDialog>
  );
}
