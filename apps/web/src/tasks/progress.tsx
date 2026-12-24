import type { TaskSummary } from "@hakerl/shared";
import { useTranslation } from "react-i18next";

/** Checklist progress as a small bar with the numbers next to it (design guide "Karte"). */
export function SubtaskProgress({ done, count }: { done: number; count: number }) {
  const { t } = useTranslation();
  if (count === 0) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span
        aria-hidden="true"
        className="inline-block h-1 w-10 overflow-hidden rounded-sm bg-border"
      >
        <span className="block h-1 bg-primary" style={{ width: `${(done / count) * 100}%` }} />
      </span>
      <span aria-hidden="true">
        {done}/{count}
      </span>
      <span className="sr-only">{t("tasks.subtasks.progress", { done, count })}</span>
    </span>
  );
}

/**
 * Progress in percent (A18, design guide "Fortschritt in Prozent"): the same small bar as
 * the checklist, with the percent next to it. The words say whether it comes from the
 * checklist or was set by hand.
 */
export function PercentProgress({ value, set }: { value: number; set: boolean }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span
        aria-hidden="true"
        className="inline-block h-1 w-10 overflow-hidden rounded-sm bg-border"
      >
        <span className="block h-1 bg-primary" style={{ width: `${String(value)}%` }} />
      </span>
      <span aria-hidden="true">{t("tasks.progress.percent", { value })}</span>
      <span className="sr-only">
        {t(set ? "tasks.progress.spokenSet" : "tasks.progress.spokenAuto", { value })}
      </span>
    </span>
  );
}

/** What a card or a row shows: the percent when it is set by hand, else the checklist. */
export function TaskProgress({ task }: { task: TaskSummary }) {
  if (task.progressSet && !task.done) {
    return <PercentProgress value={task.progress ?? 0} set />;
  }
  return <SubtaskProgress done={task.subtaskDoneCount} count={task.subtaskCount} />;
}
