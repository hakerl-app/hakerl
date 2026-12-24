import {
  type AiElaborationResult,
  type AiRefine,
  type AiRisk,
  type AiShred,
  type AiSummary,
  COMMENT_MAX,
  partialJson,
  type TaskDetails,
} from "@hakerl/shared";
import { CheckIcon, ChevronDownIcon, SparklesIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useCommentMutations } from "@/tasks/queries";

import { ElaborationView } from "./elaboration-view";
import { RefineBar } from "./refine-bar";
import { RiskView } from "./risk-view";
import { ScanLine } from "./scan-line";
import { ShredView } from "./shred-view";
import { useAiStatus } from "./queries";
import { type AiCallState, useAiCall } from "./use-ai-call";

interface TaskAiProps {
  task: TaskDetails;
  /** Whether the user may change the task: a reader gets the answer, but cannot keep it. */
  canEdit: boolean;
}

/**
 * The AI in the view of a task. Shown only while the AI is on for the installation and for
 * the project of the task (spec 6.2): otherwise there is no AI button at all. With
 * the budget or today's calls used up, a sentence says so in place of the buttons.
 *
 * One button "KI" with a menu (Phase 8c): Ausarbeiten (K1), Schreddern (K11), Risiko-Check
 * (K15) and Zusammenfassen (K3), each with a line that says what it does. At the foot of the
 * menu stands that text goes to Anthropic (K8).
 */
export function TaskAi({ task, canEdit }: TaskAiProps) {
  const { t } = useTranslation();
  const status = useAiStatus(task.projectId);
  const summary = useAiCall<AiSummary>();
  const plan = useAiCall<AiElaborationResult>();
  const shred = useAiCall<AiShred>();
  const risk = useAiCall<AiRisk>();
  const [applied, setApplied] = useState<"plan" | "shred" | null>(null);
  // "Dabei im Netz nachschlagen" (K10): off until the user ticks it, for this task only.
  const [web, setWeb] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const area = useRef<HTMLElement>(null);
  // Counts the calls: each one has its own scan line.
  const [calls, setCalls] = useState(0);
  const noticeId = useId();
  const sentence = useRef<HTMLParagraphElement>(null);
  /**
   * Whether the focus goes back once a view has closed: to the button "KI", or, when it has
   * given way to the sentence about the limit, to that sentence.
   */
  const focusBack = useRef(false);
  useEffect(() => {
    if (!focusBack.current) return;
    focusBack.current = false;
    (menuButton.current ?? sentence.current)?.focus();
  });
  const blockedBy = status.data?.blockedBy;
  const mayWeb = status.data?.webSearch === true;
  const off = !status.data || blockedBy === "OFF" || blockedBy === "PROJECT_OFF";
  const limit = blockedBy === "BUDGET" || blockedBy === "DAILY_LIMIT" ? blockedBy : null;
  const all = [summary, plan, shred, risk];
  // One call at a time: the answers come one after the other.
  const running = all.some((call) => call.state.status === "running");
  const idle = all.every((call) => call.state.status === "idle");
  // Switched off: no AI button at all. A suggestion that is open stays until the user puts
  // it away or takes it over: that is their own text by now, and no AI call.
  if (off && idle) return null;
  /**
   * Starts one function; the view of another one goes away. With `refine` the same function
   * is asked again about its suggestion (K9).
   */
  const start = (which: "summary" | "plan" | "shred" | "risk", refine: AiRefine | null = null) => {
    setApplied(null);
    for (const [name, call] of [
      ["summary", summary],
      ["plan", plan],
      ["shred", shred],
      ["risk", risk],
    ] as const) {
      if (name !== which && call.state.status !== "idle") call.reset();
    }
    setCalls((count) => count + 1);
    const path = { summary: "summary", plan: "elaborate", shred: "shred", risk: "risk" }[which];
    ({ summary, plan, shred, risk })[which].start(
      `/ai/tasks/${task.id}/${path}`,
      which === "plan" && web && mayWeb
        ? { ...(refine ? { refine } : {}), web: true }
        : refine
          ? { refine }
          : undefined,
    );
  };
  const close = (call: { reset: () => void }) => {
    call.reset();
    focusBack.current = true;
  };
  // What may be asked: working out, shredding and the risk check lead to changes, so they
  // are for people who may change the task; a summary is for everybody who sees it.
  const entries = [
    ...(canEdit
      ? ([
          ["plan", t("ai.menu.plan"), t("ai.menu.planLine")],
          ["shred", t("ai.menu.shred"), t("ai.menu.shredLine")],
          ["risk", t("ai.menu.risk"), t("ai.menu.riskLine")],
        ] as const)
      : []),
    ["summary", t("ai.menu.summary"), t("ai.menu.summaryLine")] as const,
  ];

  return (
    // No block of its own (V33): one tinted button "KI" with a menu, at the right of the
    // heading below it (V69). With an answer it takes a line of its own, above the answer.
    // For screen readers it is still an area with a name.
    <section
      ref={area}
      aria-label={t("ai.title")}
      className={cn(
        "flex flex-col gap-3",
        idle &&
          !applied &&
          !limit &&
          "relative z-[1] mb-[calc(-1*(var(--h)+--spacing(6)))] self-end",
      )}
    >
      {off ? null : limit && idle ? (
        <p ref={sentence} tabIndex={-1}>
          {t(`ai.blocked.${limit}`)}
        </p>
      ) : (
        <div className="flex justify-end">
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger asChild>
              <Button
                ref={menuButton}
                type="button"
                variant="plain"
                className="bg-secondary px-3.5 font-semibold"
                aria-describedby={noticeId}
                // Stays focusable while the answer is written.
                aria-disabled={running || undefined}
                onPointerDown={(event) => {
                  if (running) event.preventDefault();
                }}
                onKeyDown={(event) => {
                  if (running && ["Enter", " ", "ArrowDown"].includes(event.key)) {
                    event.preventDefault();
                  }
                }}
              >
                <SparklesIcon aria-hidden="true" />
                {t("ai.title")}
                <ChevronDownIcon aria-hidden="true" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                className="z-[60] flex max-h-(--radix-dropdown-menu-content-available-height) w-72 max-w-[calc(100vw-2rem)] flex-col overflow-y-auto rounded-lg border bg-card p-1.5 text-foreground shadow-float"
              >
                {entries.map(([which, label, line]) => (
                  <Fragment key={which}>
                    <DropdownMenu.Item
                      className="flex min-h-11 cursor-pointer flex-col justify-center rounded-md px-3 py-1.5 select-none focus-visible:-outline-offset-2 data-highlighted:bg-well"
                      onSelect={() => {
                        start(which);
                      }}
                    >
                      <span className="font-medium">{label}</span>
                      <span className="text-sm text-muted-foreground">{line}</span>
                    </DropdownMenu.Item>
                    {which === "plan" && mayWeb ? (
                      <DropdownMenu.CheckboxItem
                        checked={web}
                        onCheckedChange={setWeb}
                        // Only a choice: the menu stays open for "Ausarbeiten" itself.
                        onSelect={(event) => {
                          event.preventDefault();
                        }}
                        className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-md py-1.5 pr-3 pl-6 select-none focus-visible:-outline-offset-2 data-highlighted:bg-well"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "mt-0.5 grid size-[1.125rem] shrink-0 place-items-center rounded-sm text-primary-foreground",
                            web ? "bg-primary" : "inset-ring-[1.5px] inset-ring-track",
                          )}
                        >
                          {web ? <CheckIcon className="size-3.5" strokeWidth={3} /> : null}
                        </span>
                        <span className="flex min-w-0 flex-col">
                          <span className="font-medium">{t("ai.menu.web")}</span>
                          <span className="text-sm text-muted-foreground">
                            {t("ai.menu.webLine")}
                          </span>
                        </span>
                      </DropdownMenu.CheckboxItem>
                    ) : null}
                  </Fragment>
                ))}
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <p className="px-3 py-1.5 text-sm text-muted-foreground">{t("ai.notice")}</p>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          <span id={noticeId} className="sr-only">
            {t("ai.notice")}
          </span>
        </div>
      )}
      {/* While the AI works: a bright line over the task window and the scan sound (J6). */}
      {running ? <ScanLine key={calls} within={area} /> : null}
      <p role="status" className={applied ? "font-medium" : "sr-only"}>
        {applied === "plan"
          ? t("ai.plan.applied")
          : applied === "shred"
            ? t("ai.shred.applied")
            : ""}
      </p>
      {plan.state.status === "idle" ? null : (
        <ElaborationView
          task={task}
          state={plan.state}
          onRetry={() => {
            start("plan");
          }}
          onRefine={(refine) => {
            start("plan", refine);
          }}
          onClose={(wasApplied) => {
            close(plan);
            setApplied(wasApplied ? "plan" : null);
          }}
        />
      )}
      {shred.state.status === "idle" ? null : (
        <ShredView
          task={task}
          state={shred.state}
          onRetry={() => {
            start("shred");
          }}
          onRefine={(refine) => {
            start("shred", refine);
          }}
          onClose={(wasApplied) => {
            close(shred);
            setApplied(wasApplied ? "shred" : null);
          }}
        />
      )}
      {risk.state.status === "idle" ? null : (
        <RiskView
          task={task}
          state={risk.state}
          onRetry={() => {
            start("risk");
          }}
          onRefine={(refine) => {
            start("risk", refine);
          }}
          onClose={() => {
            close(risk);
          }}
        />
      )}
      {summary.state.status === "idle" ? null : (
        <SummaryView
          task={task}
          canEdit={canEdit}
          state={summary.state}
          onRetry={() => {
            start("summary");
          }}
          onRefine={(refine) => {
            start("summary", refine);
          }}
          onClose={() => {
            close(summary);
          }}
        />
      )}
    </section>
  );
}

interface SummaryViewProps {
  task: TaskDetails;
  canEdit: boolean;
  state: Exclude<AiCallState<AiSummary>, { status: "idle" }>;
  onRetry: () => void;
  /** Asks again, with a wish (K9) or without one. */
  onRefine: (refine: AiRefine | null) => void;
  onClose: () => void;
}

/** What has arrived of a summary: the checked answer, or the part written so far. */
function shownOf(state: SummaryViewProps["state"]): Partial<AiSummary> {
  if (state.status === "done") return state.result;
  if (state.status !== "running") return {};
  const value = partialJson(state.text);
  if (typeof value !== "object" || value === null) return {};
  const { kurzfassung, offenePunkte } = value as Record<string, unknown>;
  return {
    ...(typeof kurzfassung === "string" ? { kurzfassung } : {}),
    ...(Array.isArray(offenePunkte)
      ? { offenePunkte: offenePunkte.filter((point) => typeof point === "string") }
      : {}),
  };
}

/**
 * The summary of a task (K3): it builds up while the AI writes. It is only shown; the user
 * may keep it as a comment, or put it away (K5).
 */
function SummaryView({ task, canEdit, state, onRetry, onRefine, onClose }: SummaryViewProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const view = useRef<HTMLElement>(null);
  const { create } = useCommentMutations(task.id, task.projectId);
  const [saved, setSaved] = useState(false);
  const shown = shownOf(state);
  const points = shown.offenePunkte ?? [];

  const onSave = () => {
    if (state.status !== "done") return;
    const { kurzfassung, offenePunkte } = state.result;
    const body = [
      t("ai.summary.commentHead", { text: kurzfassung }),
      ...(offenePunkte.length > 0
        ? ["", t("ai.summary.open") + ":", ...offenePunkte.map((point) => `- ${point}`)]
        : []),
    ].join("\n");
    create.mutate(
      { body: body.slice(0, COMMENT_MAX) },
      {
        onSuccess: () => {
          setSaved(true);
        },
      },
    );
  };

  return (
    <section
      ref={view}
      // Takes the focus when "Noch einmal versuchen" goes away with what it did.
      tabIndex={-1}
      aria-labelledby={headingId}
      className="flex flex-col gap-2 rounded-lg border bg-card p-3"
    >
      <h3 id={headingId} className="font-sans text-xs font-semibold text-muted-foreground">
        {t("ai.summary.title")}
      </h3>
      {/* What happens, in words, for screen readers too; the text itself is not read out
          piece by piece. In sight while the AI writes and after saving. */}
      <p
        role="status"
        className={
          state.status === "running" ? "text-muted-foreground" : saved ? "font-medium" : "sr-only"
        }
      >
        {state.status === "running"
          ? t("ai.working")
          : state.status === "done"
            ? saved
              ? t("ai.summary.saved")
              : t("ai.summary.done")
            : ""}
      </p>
      {state.status === "failed" ? (
        <FormError message={errorMessage(t, state.error)} />
      ) : (
        <>
          {shown.kurzfassung ? (
            <p className="break-words whitespace-pre-line">{shown.kurzfassung}</p>
          ) : null}
          {shown.offenePunkte === undefined ? null : (
            <>
              <h4 className="font-sans text-sm font-semibold">{t("ai.summary.open")}</h4>
              {points.length === 0 ? (
                state.status === "done" ? (
                  <p className="text-muted-foreground">{t("ai.summary.noOpen")}</p>
                ) : null
              ) : (
                <ul className="list-disc pl-5">
                  {points.map((point, index) => (
                    // The points only grow at the end while the answer is written.
                    <li key={index} className="break-words">
                      {point}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
      {/* Once kept as a comment, the summary is the user's own: nothing to sharpen. */}
      {state.status === "done" && !saved ? (
        <RefineBar
          previous={state.result}
          onRefine={(refine) => {
            onRefine(refine);
            view.current?.focus();
          }}
        />
      ) : null}
      {state.status === "done" ? (
        <FormError message={create.error ? errorMessage(t, create.error) : null} />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {state.status === "running" ? (
          <Button type="button" variant="secondary" onClick={onClose}>
            {t("ai.cancel")}
          </Button>
        ) : null}
        {state.status === "failed" ? (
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
        ) : null}
        {state.status === "done" && canEdit && !saved ? (
          <Button type="button" disabled={create.isPending} onClick={onSave}>
            {t("ai.summary.save")}
          </Button>
        ) : null}
        {state.status === "running" ? null : (
          <Button type="button" variant="secondary" onClick={onClose}>
            {t(state.status === "done" && !saved ? "ai.discard" : "common.close")}
          </Button>
        )}
      </div>
    </section>
  );
}
