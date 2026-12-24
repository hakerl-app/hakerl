import {
  AI_APPLY_DESCRIPTION_MAX,
  type AiElaboration,
  type AiElaborationResult,
  type AiRefine,
  partialJson,
  type TaskDetails,
} from "@hakerl/shared";
import { type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useApplySuggestion } from "@/tasks/queries";

import { linesOf, planDescription } from "./plan-text";
import { RefineBar } from "./refine-bar";
import type { AiCallState } from "./use-ai-call";
import { Checkbox } from "@/components/ui/checkbox";

interface ElaborationViewProps {
  task: TaskDetails;
  state: Exclude<AiCallState<AiElaborationResult>, { status: "idle" }>;
  onRetry: () => void;
  /** Asks again, with a wish (K9) or without one. */
  onRefine: (refine: AiRefine | null) => void;
  /** Puts the suggestion away; `applied` says that it was taken over before. */
  onClose: (applied: boolean) => void;
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** What has arrived of a plan while it is written, in the form of the finished one. */
function arrived(written: string): AiElaboration {
  const value = partialJson(written);
  const plan = (typeof value === "object" && value !== null ? value : {}) as Record<
    string,
    unknown
  >;
  return {
    zusammenfassung: text(plan["zusammenfassung"]),
    schritte: (Array.isArray(plan["schritte"]) ? plan["schritte"] : []).flatMap((step: unknown) => {
      if (typeof step !== "object" || step === null) return [];
      const { titel, hinweis } = step as Record<string, unknown>;
      return text(titel) === "" ? [] : [{ titel: text(titel), hinweis: text(hinweis) }];
    }),
    voraussetzungen: strings(plan["voraussetzungen"]),
    risiken: strings(plan["risiken"]),
    rueckfallplan: text(plan["rueckfallplan"]),
    aufwand: text(plan["aufwand"]),
  };
}

const CARD = "flex flex-col gap-3 rounded-lg border bg-card p-3";
const SMALL_HEADING = "font-sans text-xs font-semibold";

/**
 * The plan the AI made for a task (K1). While it is written it builds up in sight. Once it
 * is there the user edits it and chooses what to keep: steps become checklist items, the
 * rest a section at the end of the description. Nothing changes before "Übernehmen" (K5).
 */
export function ElaborationView({ task, state, onRetry, onRefine, onClose }: ElaborationViewProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const view = useRef<HTMLElement>(null);
  return (
    // Takes the focus when a button in it goes away with what it did ("Noch einmal versuchen").
    <section ref={view} tabIndex={-1} aria-labelledby={headingId} className={CARD}>
      <h3 id={headingId} className={`${SMALL_HEADING} text-muted-foreground`}>
        {t("ai.plan.title")}
      </h3>
      {/* What happens, in words; the text itself is not read out piece by piece. */}
      <p role="status" className={state.status === "running" ? "text-muted-foreground" : "sr-only"}>
        {state.status === "running"
          ? state.search !== undefined && state.text === ""
            ? t("ai.plan.searching", { query: state.search })
            : t("ai.working")
          : state.status === "done"
            ? t("ai.plan.done")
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
          <Preview plan={arrived(state.text)} />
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
        <Editor
          task={task}
          plan={state.result}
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

/** The plan as far as it is written: to read, not to edit yet. */
function Preview({ plan }: { plan: AiElaboration }) {
  const { t } = useTranslation();
  const part = (title: string, content: ReactNode) => (
    <div className="flex flex-col gap-1">
      <h4 className={SMALL_HEADING}>{title}</h4>
      {content}
    </div>
  );
  const points = (entries: readonly string[]) => (
    <ul className="list-disc pl-5">
      {entries.map((entry, index) => (
        // While the answer is written the lists only grow at their end.
        <li key={index} className="break-words">
          {entry}
        </li>
      ))}
    </ul>
  );
  return (
    <div className="flex flex-col gap-3">
      {plan.zusammenfassung ? <p className="break-words">{plan.zusammenfassung}</p> : null}
      {plan.schritte.length > 0
        ? part(
            t("ai.plan.steps"),
            <ol className="list-decimal pl-5">
              {plan.schritte.map((step, index) => (
                <li key={index} className="break-words">
                  {step.titel}
                  {step.hinweis ? (
                    <span className="block text-sm text-muted-foreground">{step.hinweis}</span>
                  ) : null}
                </li>
              ))}
            </ol>,
          )
        : null}
      {plan.voraussetzungen.length > 0
        ? part(t("ai.plan.prerequisites"), points(plan.voraussetzungen))
        : null}
      {plan.risiken.length > 0 ? part(t("ai.plan.risks"), points(plan.risiken)) : null}
      {plan.rueckfallplan
        ? part(t("ai.plan.fallback"), <p className="break-words">{plan.rueckfallplan}</p>)
        : null}
      {plan.aufwand
        ? part(t("ai.plan.effort"), <p className="break-words">{plan.aufwand}</p>)
        : null}
    </div>
  );
}

interface StepDraft {
  keep: boolean;
  title: string;
  hint: string;
}
interface PartDraft {
  keep: boolean;
  text: string;
}

const FIELD = "field field-area w-full";
const CHECK = "flex min-h-11 cursor-pointer items-center gap-3";

/** The finished plan, to edit and to choose from. */
function Editor({
  task,
  plan,
  onClose,
  refine,
}: {
  task: TaskDetails;
  plan: AiElaborationResult;
  onClose: (applied: boolean) => void;
  /** "Nachschärfen" and "Neu erzeugen" (K9). */
  refine: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const apply = useApplySuggestion(task.id);
  const [steps, setSteps] = useState<StepDraft[]>(() =>
    plan.schritte.map((step) => ({ keep: true, title: step.titel, hint: step.hinweis })),
  );
  // A part that the AI left empty is not offered.
  const draft = (value: string): PartDraft => ({ keep: value.trim() !== "", text: value });
  const [summary, setSummary] = useState(() => draft(plan.zusammenfassung));
  const [prerequisites, setPrerequisites] = useState(() => draft(plan.voraussetzungen.join("\n")));
  const [risks, setRisks] = useState(() => draft(plan.risiken.join("\n")));
  const [fallback, setFallback] = useState(() => draft(plan.rueckfallplan));
  const [effort, setEffort] = useState(() => draft(plan.aufwand));
  const hasHints = plan.schritte.some((step) => step.hinweis !== "");
  const [hints, setHints] = useState(hasHints);
  const sources = plan.quellen ?? [];
  const [withSources, setWithSources] = useState(sources.length > 0);
  const noteId = useId();

  const kept = steps.filter((step) => step.keep && step.title.trim() !== "");
  const description = planDescription(t, {
    summary: summary.keep ? summary.text : null,
    prerequisites: prerequisites.keep ? linesOf(prerequisites.text) : null,
    risks: risks.keep ? linesOf(risks.text) : null,
    fallback: fallback.keep ? fallback.text : null,
    effort: effort.keep ? effort.text : null,
    hints: hints ? kept.map((step) => ({ title: step.title, hint: step.hint })) : [],
    sources: withSources ? sources : [],
  });
  const nothing = kept.length === 0 && description === "";
  // More than one takeover carries: said here, before the server refuses it.
  const tooLong = description.length > AI_APPLY_DESCRIPTION_MAX;
  const number = new Intl.NumberFormat(i18n.language);

  const setStep = (index: number, change: Partial<StepDraft>) => {
    setSteps((current) =>
      current.map((step, place) => (place === index ? { ...step, ...change } : step)),
    );
  };
  const part = (
    label: string,
    value: PartDraft,
    set: (next: PartDraft) => void,
    options: { hint?: string; single?: boolean } = {},
  ) =>
    value.text.trim() === "" && !value.keep ? null : (
      <div className="flex flex-col gap-1">
        <label className={CHECK}>
          <Checkbox
            checked={value.keep}
            onChange={(event) => {
              set({ ...value, keep: event.target.checked });
            }}
          />
          <span className="font-medium">{label}</span>
        </label>
        {options.single ? (
          <Input
            aria-label={t("ai.plan.textOf", { part: label })}
            disabled={!value.keep}
            maxLength={300}
            value={value.text}
            onChange={(event) => {
              set({ ...value, text: event.target.value });
            }}
          />
        ) : (
          <textarea
            aria-label={t("ai.plan.textOf", { part: label })}
            className={FIELD}
            rows={Math.min(8, Math.max(2, value.text.split("\n").length + 1))}
            disabled={!value.keep}
            maxLength={4000}
            value={value.text}
            onChange={(event) => {
              set({ ...value, text: event.target.value });
            }}
          />
        )}
        {options.hint ? <p className="text-sm text-muted-foreground">{options.hint}</p> : null}
      </div>
    );

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (nothing || tooLong || apply.isPending) return;
        apply.mutate(
          { subtasks: kept.map((step) => step.title.trim()), description },
          {
            onSuccess: () => {
              onClose(true);
            },
          },
        );
      }}
    >
      {steps.length > 0 ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="pb-1 field-label">{t("ai.plan.stepsLegend")}</legend>
          <ul className="flex flex-col gap-2">
            {steps.map((step, index) => (
              <li key={index} className="flex items-start gap-1">
                <label className={`${CHECK} min-w-11 justify-center`}>
                  <Checkbox
                    aria-label={t("ai.plan.keepStep", { number: index + 1 })}
                    checked={step.keep}
                    onChange={(event) => {
                      setStep(index, { keep: event.target.checked });
                    }}
                  />
                </label>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Input
                    aria-label={t("ai.plan.step", { number: index + 1 })}
                    disabled={!step.keep}
                    maxLength={300}
                    value={step.title}
                    onChange={(event) => {
                      setStep(index, { title: event.target.value });
                    }}
                  />
                  {step.hint ? (
                    <p className="text-sm break-words text-muted-foreground">{step.hint}</p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}

      <fieldset className="flex flex-col gap-2">
        <legend className="pb-1 field-label">{t("ai.plan.descriptionLegend")}</legend>
        {part(t("ai.plan.summary"), summary, setSummary)}
        {part(t("ai.plan.prerequisites"), prerequisites, setPrerequisites, {
          hint: t("ai.plan.perLine"),
        })}
        {part(t("ai.plan.risks"), risks, setRisks, { hint: t("ai.plan.perLine") })}
        {part(t("ai.plan.fallback"), fallback, setFallback)}
        {part(t("ai.plan.effort"), effort, setEffort, { single: true })}
        {hasHints ? (
          <label className={CHECK}>
            <Checkbox
              checked={hints}
              onChange={(event) => {
                setHints(event.target.checked);
              }}
            />
            <span className="font-medium">{t("ai.plan.hints")}</span>
          </label>
        ) : null}
        {sources.length > 0 ? (
          <div className="flex flex-col">
            <label className={CHECK}>
              <Checkbox
                checked={withSources}
                onChange={(event) => {
                  setWithSources(event.target.checked);
                }}
              />
              <span className="font-medium">{t("ai.plan.sources")}</span>
            </label>
            <ul>
              {sources.map((source) => (
                <li key={source.url}>
                  <a
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-11 flex-col justify-center rounded-md"
                  >
                    <span className="font-medium break-words text-secondary-foreground underline">
                      {source.title}
                    </span>
                    <span className="text-sm break-words text-muted-foreground">
                      {new URL(source.url).hostname}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : plan.quellen ? (
          <p className="text-sm text-muted-foreground">{t("ai.plan.noSources")}</p>
        ) : null}
      </fieldset>

      {refine}
      <FormError message={apply.error ? errorMessage(t, apply.error) : null} />
      {/* What "Übernehmen" will do, before it is done. */}
      <p id={noteId} className="text-sm text-muted-foreground">
        {nothing
          ? t("ai.plan.nothing")
          : tooLong
            ? t("ai.plan.tooLong", {
                length: number.format(description.length),
                max: number.format(AI_APPLY_DESCRIPTION_MAX),
              })
            : [
                kept.length > 0 ? t("ai.plan.willAddSteps", { count: kept.length }) : "",
                description === "" ? "" : t("ai.plan.willAddText"),
              ]
                .filter((sentence) => sentence !== "")
                .join(" ")}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          aria-describedby={noteId}
          aria-disabled={nothing || tooLong || apply.isPending || undefined}
        >
          {t("ai.plan.apply")}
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
