import type { AiDayPlan, AiRefine } from "@hakerl/shared";
import { SparklesIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { usePlanMyDay } from "@/my-day/queries";
import { DeadlineLabel } from "@/tasks/deadline-label";
import { DueLabel } from "@/tasks/due-label";

import { arrivedDayPlan, arrivedGreeting } from "./day-plan-arrived";
import { useAiStatus } from "./queries";
import { RefineBar } from "./refine-bar";
import { SpeechBubble } from "./speech-bubble";
import { type AiCallState, useAiCall } from "./use-ai-call";
import { Checkbox } from "@/components/ui/checkbox";

/**
 * The AI on "Mein Tag" (K4): proposes which of the user's open tasks to do today, and in
 * which order. Shown only while the AI is on (spec 6.2); with the budget or today's
 * calls used up, a sentence says so in place of the button. Next to the button stands that
 * text goes to Anthropic (K8). The list changes only when the user takes the plan over (K5).
 */
interface DayPlanParts {
  /** The button "Tagesplan vorschlagen", or null while the AI is off or a limit is reached. */
  button: ReactNode;
  /** The sentence about a limit and what was done; it stands below "Vorschläge". */
  rest: ReactNode;
  /**
   * The plan while it is open, or null: a section of its own above "Vorschläge" (V55), with
   * the heading "Tagesplan" and `planCount`.
   */
  plan: ReactNode;
  /** How many tasks the open plan holds so far. */
  planCount: number;
  /** The id of the sentence that says where the text goes; null without the button. */
  noticeId: string | null;
}

/**
 * The plan of the day by the AI (K4). The page decides where its parts stand (V34, V55): the
 * button at the end of the heading "Vorschläge", the sentences below it, the open plan in a
 * section of its own above them.
 */
export function DayPlan({ children }: { children: (parts: DayPlanParts) => ReactNode }) {
  const { t } = useTranslation();
  const status = useAiStatus();
  const plan = useAiCall<AiDayPlan>();
  const [applied, setApplied] = useState(false);
  const button_ = useRef<HTMLButtonElement>(null);
  const noticeId = useId();
  const sentence = useRef<HTMLParagraphElement>(null);
  /** Set when the plan has closed: the focus goes back to the button, or to the sentence in its place. */
  const focusBack = useRef(false);
  useEffect(() => {
    if (!focusBack.current) return;
    focusBack.current = false;
    (button_.current ?? sentence.current)?.focus();
  });
  const blockedBy = status.data?.blockedBy;
  const off = !status.data || blockedBy === "OFF" || blockedBy === "PROJECT_OFF";
  const limit = blockedBy === "BUDGET" || blockedBy === "DAILY_LIMIT" ? blockedBy : null;
  const idle = plan.state.status === "idle";
  // Switched off: no AI button. A plan that is open stays: taking it over is no AI call.
  if (off && idle) {
    return children({ button: null, rest: null, plan: null, planCount: 0, noticeId: null });
  }
  const running = plan.state.status === "running";
  /** Asks for a plan; with `refine` once more about the plan there is, with a wish (K9). */
  const start = (refine: AiRefine | null = null) => {
    setApplied(false);
    plan.start("/ai/day-plan", refine ? { refine } : undefined);
  };

  const offered = !off && !(limit && idle);
  const button = offered ? (
    <Button
      ref={button_}
      type="button"
      variant="plain"
      aria-describedby={noticeId}
      // Stays focusable while the answer is written.
      aria-disabled={running || undefined}
      onClick={() => {
        if (!running) start();
      }}
    >
      <SparklesIcon aria-hidden="true" />
      {t("ai.dayPlan.start")}
    </Button>
  ) : null;
  const rest = (
    <section aria-label={t("ai.dayPlan.label")} className="flex flex-col gap-2">
      {!off && limit && idle ? (
        <p ref={sentence} tabIndex={-1} className="text-muted-foreground">
          {t(`ai.blocked.${limit}`)}
        </p>
      ) : null}
      <p role="status" className={applied ? "font-medium" : "sr-only"}>
        {applied ? t("ai.dayPlan.applied") : ""}
      </p>
    </section>
  );
  const view =
    plan.state.status === "idle" ? null : (
      <DayPlanView
        state={plan.state}
        onRetry={() => {
          start();
        }}
        onRefine={start}
        onClose={(wasApplied) => {
          plan.reset();
          setApplied(wasApplied);
          // The focus goes back to where the plan was asked for.
          focusBack.current = true;
        }}
      />
    );
  const planCount =
    plan.state.status === "done"
      ? plan.state.result.entries.length
      : plan.state.status === "running"
        ? arrivedDayPlan(plan.state.text, plan.state.context).length
        : 0;
  return children({
    button,
    rest,
    plan: view,
    planCount,
    noticeId: offered ? noticeId : null,
  });
}

type Entry = AiDayPlan["entries"][number];

interface DayPlanViewProps {
  state: Exclude<AiCallState<AiDayPlan>, { status: "idle" }>;
  onRetry: () => void;
  /** Asks again, with a wish (K9) or without one. */
  onRefine: (refine: AiRefine | null) => void;
  /** Puts the plan away; `applied` says that it was taken over before. */
  onClose: (applied: boolean) => void;
}

const SMALL = "text-sm";

/** The plan for today: it builds up while the AI writes; then the user chooses from it. */
function DayPlanView({ state, onRetry, onRefine, onClose }: DayPlanViewProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const view = useRef<HTMLElement>(null);
  const close = () => {
    onClose(false);
  };
  // The plan as the model knows it: its greeting, and the tasks by their titles, each with
  // its reason (K9). The tasks themselves are in the data of the call anyway.
  const refine =
    state.status === "done" ? (
      <RefineBar
        previous={{
          begruessung: state.result.greeting,
          reihenfolge: state.result.entries.map((entry) => ({
            titel: entry.task.title,
            begruendung: entry.reason,
          })),
        }}
        onRefine={(wish) => {
          onRefine(wish);
          view.current?.focus();
        }}
      />
    ) : null;
  // K17: the greeting opens the plan, once it is complete; the same bubble stays when the
  // answer is finished.
  const greeting =
    state.status === "done"
      ? state.result.greeting
      : state.status === "running"
        ? arrivedGreeting(state.text)
        : null;
  return (
    <section
      ref={view}
      // Takes the focus when "Noch einmal versuchen" goes away with what it did.
      tabIndex={-1}
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border bg-card p-3"
    >
      <h3 id={headingId} className={`font-sans text-xs font-semibold text-muted-foreground`}>
        {t("ai.dayPlan.title")}
      </h3>
      {/* What happens, in words; the text itself is not read out piece by piece. */}
      <p role="status" className={state.status === "running" ? "text-muted-foreground" : "sr-only"}>
        {state.status === "running"
          ? t("ai.working")
          : state.status === "done"
            ? t(state.result.entries.length > 0 ? "ai.dayPlan.done" : "ai.dayPlan.empty")
            : ""}
      </p>
      {greeting ? <SpeechBubble key={greeting} text={greeting} /> : null}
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
            <Button type="button" variant="secondary" onClick={close}>
              {t("common.close")}
            </Button>
          </div>
        </>
      ) : null}
      {state.status === "running" ? (
        <>
          <ol className="flex flex-col">
            {arrivedDayPlan(state.text, state.context).map((entry, index) => (
              // While the answer is written the list only grows at its end.
              <li key={index} className="flex flex-col gap-0.5 border-b py-2 last:border-b-0">
                <EntryText entry={entry} place={index + 1} />
              </li>
            ))}
          </ol>
          <div>
            <Button type="button" variant="secondary" onClick={close}>
              {t("ai.cancel")}
            </Button>
          </div>
        </>
      ) : null}
      {state.status === "done" ? (
        state.result.entries.length > 0 ? (
          <Chooser plan={state.result} onClose={onClose} refine={refine} />
        ) : (
          <>
            <p>{t("ai.dayPlan.empty")}</p>
            {refine}
            <div>
              <Button type="button" variant="secondary" onClick={close}>
                {t("common.close")}
              </Button>
            </div>
          </>
        )
      ) : null}
    </section>
  );
}

/** One task of the plan: its place and title, where it comes from, and why it is there. */
function EntryText({
  entry,
  place,
  titleId,
  reasonId,
}: {
  entry: Entry;
  place: number;
  titleId?: string;
  reasonId?: string;
}) {
  return (
    <>
      <span id={titleId} className="font-medium break-words">
        {place}. {entry.task.title}
      </span>
      <span className={`${SMALL} break-words text-muted-foreground`}>
        {entry.task.projectName}
        {entry.task.dueDate ? (
          // The dot stays with the date when the line breaks.
          <span className="whitespace-nowrap">
            {" · "}
            <DueLabel task={entry.task} />
          </span>
        ) : null}
        {entry.task.deadline ? (
          <span className="whitespace-nowrap">
            {" · "}
            <DeadlineLabel task={entry.task} />
          </span>
        ) : null}
      </span>
      {entry.reason ? (
        <span id={reasonId} className={`${SMALL} break-words`}>
          {entry.reason}
        </span>
      ) : null}
    </>
  );
}

/** The finished plan: every task can be left out; the rest is taken over in its order. */
function Chooser({
  plan,
  onClose,
  refine,
}: {
  plan: AiDayPlan;
  onClose: (applied: boolean) => void;
  /** "Nachschärfen" and "Neu erzeugen" (K9). */
  refine: ReactNode;
}) {
  const { t } = useTranslation();
  const apply = usePlanMyDay();
  const [keep, setKeep] = useState<boolean[]>(() => plan.entries.map(() => true));
  const noteId = useId();
  const rowId = useId();
  const chosen = plan.entries.filter((_, index) => keep[index]).map((entry) => entry.task.id);

  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (chosen.length === 0 || apply.isPending) return;
        apply.mutate(chosen, {
          onSuccess: () => {
            onClose(true);
          },
        });
      }}
    >
      <fieldset>
        <legend className="pb-1 field-label">{t("ai.dayPlan.legend")}</legend>
        <ol className="flex flex-col">
          {plan.entries.map((entry, index) => (
            <li key={entry.task.id} className="border-b last:border-b-0">
              <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
                <Checkbox
                  className="mt-0.5"
                  aria-labelledby={`${rowId}-title-${index}`}
                  aria-describedby={entry.reason ? `${rowId}-reason-${index}` : undefined}
                  checked={keep[index] ?? false}
                  onChange={(event) => {
                    setKeep((current) =>
                      current.map((value, place) =>
                        place === index ? event.target.checked : value,
                      ),
                    );
                  }}
                />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <EntryText
                    entry={entry}
                    place={index + 1}
                    titleId={`${rowId}-title-${index}`}
                    reasonId={`${rowId}-reason-${index}`}
                  />
                </span>
              </label>
            </li>
          ))}
        </ol>
      </fieldset>
      {refine}
      <FormError message={apply.error ? errorMessage(t, apply.error) : null} />
      {/* What "Übernehmen" will do, before it is done. */}
      <p id={noteId} className={`${SMALL} text-muted-foreground`}>
        {chosen.length === 0
          ? t("ai.plan.nothing")
          : t("ai.dayPlan.willApply", { count: chosen.length })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          aria-describedby={noteId}
          aria-disabled={chosen.length === 0 || apply.isPending || undefined}
        >
          {t("ai.dayPlan.apply")}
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
