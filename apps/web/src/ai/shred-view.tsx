import { type AiRefine, type AiShred, partialJson, type TaskDetails } from "@hakerl/shared";
import { type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useEffects } from "@/effects/use-effects";
import { markFresh } from "@/tasks/fresh-subtasks";
import { useApplyShred } from "@/tasks/queries";

import { RefineBar } from "./refine-bar";
import type { AiCallState } from "./use-ai-call";

interface ShredViewProps {
  task: TaskDetails;
  state: Exclude<AiCallState<AiShred>, { status: "idle" }>;
  onRetry: () => void;
  /** Asks again, with a wish (K9) or without one. */
  onRefine: (refine: AiRefine | null) => void;
  /** Puts the steps away; `applied` says that they were taken over before. */
  onClose: (applied: boolean) => void;
}

/** What has arrived of the steps while they are written. */
function arrived(written: string): AiShred["schritte"] {
  const value = partialJson(written);
  const steps =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)["schritte"]
      : undefined;
  return (Array.isArray(steps) ? steps : []).flatMap((step: unknown) => {
    if (typeof step !== "object" || step === null) return [];
    const { titel, minuten } = step as Record<string, unknown>;
    return typeof titel === "string" && titel !== ""
      ? [{ titel, minuten: typeof minuten === "number" ? minuten : 0 }]
      : [];
  });
}

const CARD = "flex flex-col gap-3 rounded-lg border bg-card p-3";
const SMALL_HEADING = "font-sans text-xs font-semibold";

/**
 * "Schreddern" (K11): the task in small steps, each with its minutes. Like the plan of K1
 * every step can be edited and left out; "Übernehmen" adds the chosen ones as checklist
 * items below the ones there are. Nothing changes before that (K5).
 */
export function ShredView({ task, state, onRetry, onRefine, onClose }: ShredViewProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const view = useRef<HTMLElement>(null);
  return (
    <section ref={view} tabIndex={-1} aria-labelledby={headingId} className={CARD}>
      <h3 id={headingId} className={`${SMALL_HEADING} text-muted-foreground`}>
        {t("ai.shred.title")}
      </h3>
      <p role="status" className={state.status === "running" ? "text-muted-foreground" : "sr-only"}>
        {state.status === "running"
          ? t("ai.working")
          : state.status === "done"
            ? t("ai.shred.done")
            : ""}
      </p>
      {state.status === "failed" ? (
        <>
          <FormError message={errorMessage(t, state.error)} />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                onRetry();
                view.current?.focus();
              }}
            >
              {t("ai.retry")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                onClose(false);
              }}
            >
              {t("common.close")}
            </Button>
          </div>
        </>
      ) : null}
      {state.status === "running" ? (
        <>
          <ol className="list-decimal pl-5">
            {arrived(state.text).map((step, index) => (
              // While the answer is written the list only grows at its end.
              <li key={index} className="break-words">
                {step.titel}
              </li>
            ))}
          </ol>
          <div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                onClose(false);
              }}
            >
              {t("ai.cancel")}
            </Button>
          </div>
        </>
      ) : null}
      {state.status === "done" ? (
        <StepsEditor
          task={task}
          steps={state.result.schritte}
          onClose={onClose}
          refine={
            <RefineBar
              previous={state.result}
              onRefine={(refine) => {
                onRefine(refine);
                view.current?.focus();
              }}
            />
          }
        />
      ) : null}
    </section>
  );
}

interface StepDraft {
  keep: boolean;
  title: string;
  minutes: string;
}

/** The steps to edit and to choose from, with the sum of the chosen minutes. */
function StepsEditor({
  task,
  steps,
  onClose,
  refine,
}: {
  task: TaskDetails;
  steps: AiShred["schritte"];
  onClose: (applied: boolean) => void;
  /** "Nachschärfen" and "Neu erzeugen" (K9). */
  refine: ReactNode;
}) {
  const { t } = useTranslation();
  const { motion } = useEffects();
  const apply = useApplyShred(task.id);
  const [drafts, setDrafts] = useState<StepDraft[]>(() =>
    steps.map((step) => ({ keep: true, title: step.titel, minutes: String(step.minuten) })),
  );
  const minutesOf = (draft: StepDraft) => {
    const value = Number.parseInt(draft.minutes, 10);
    return Number.isInteger(value) && value >= 1 && value <= 600 ? value : null;
  };
  const kept = drafts.filter((draft) => draft.keep && draft.title.trim() !== "");
  const sum = kept.reduce((total, draft) => total + (minutesOf(draft) ?? 0), 0);
  const set = (index: number, change: Partial<StepDraft>) => {
    setDrafts((current) =>
      current.map((draft, place) => (place === index ? { ...draft, ...change } : draft)),
    );
  };

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (kept.length === 0 || apply.isPending) return;
        const before = new Set(task.subtasks.map((subtask) => subtask.id));
        apply.mutate(
          {
            schritte: kept.map((draft) => ({
              titel: draft.title.trim(),
              minuten: minutesOf(draft),
            })),
          },
          {
            onSuccess: (changed) => {
              // With effects the new items come into their place in the checklist.
              if (motion) {
                markFresh(
                  changed.subtasks
                    .filter((subtask) => !before.has(subtask.id))
                    .map((subtask) => subtask.id),
                );
              }
              onClose(true);
            },
          },
        );
      }}
    >
      <p className="text-sm text-muted-foreground">
        {t("ai.shred.count", { count: kept.length })} · {t("ai.shred.sum", { count: sum })}
      </p>
      <ul className="flex flex-col gap-1">
        {drafts.map((draft, index) => (
          <li key={index} className="flex items-center gap-2">
            <Checkbox
              aria-label={t("ai.shred.keep", { title: draft.title })}
              checked={draft.keep}
              onChange={(event) => {
                set(index, { keep: event.target.checked });
              }}
            />
            <Input
              aria-label={t("ai.shred.stepTitle", { place: index + 1 })}
              className="min-w-0 flex-1"
              disabled={!draft.keep}
              maxLength={300}
              value={draft.title}
              onChange={(event) => {
                set(index, { title: event.target.value });
              }}
            />
            <Input
              aria-label={t("ai.shred.stepMinutes", { place: index + 1 })}
              className="w-18 shrink-0 text-right tabular-nums"
              inputMode="numeric"
              disabled={!draft.keep}
              maxLength={3}
              value={draft.minutes}
              onChange={(event) => {
                set(index, { minutes: event.target.value.replace(/\D/g, "") });
              }}
            />
            <span aria-hidden="true" className="text-sm text-muted-foreground">
              {t("tasks.subtasks.minutesUnit")}
            </span>
          </li>
        ))}
      </ul>
      {refine}
      <FormError message={apply.error ? errorMessage(t, apply.error) : null} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={kept.length === 0} loading={apply.isPending}>
          {t("ai.shred.apply", { count: kept.length })}
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            onClose(false);
          }}
        >
          {t("ai.discard")}
        </Button>
      </div>
    </form>
  );
}
