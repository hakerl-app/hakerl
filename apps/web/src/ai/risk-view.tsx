import {
  type AiRefine,
  type AiRisk,
  COMMENT_MAX,
  partialJson,
  type TaskDetails,
} from "@hakerl/shared";
import { CheckIcon, ListPlusIcon, MessageSquarePlusIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { useCommentMutations, useSubtaskMutations } from "@/tasks/queries";

import { RefineBar } from "./refine-bar";
import type { AiCallState } from "./use-ai-call";

type Hint = AiRisk["hinweise"][number];

interface RiskViewProps {
  task: TaskDetails;
  state: Exclude<AiCallState<AiRisk>, { status: "idle" }>;
  onRetry: () => void;
  /** Asks again, with a wish (K9) or without one. */
  onRefine: (refine: AiRefine | null) => void;
  onClose: () => void;
}

/** What has arrived of the hints while they are written. */
function arrived(written: string): Hint[] {
  const value = partialJson(written);
  const hints =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)["hinweise"]
      : undefined;
  const text = (entry: unknown) => (typeof entry === "string" ? entry : "");
  return (Array.isArray(hints) ? hints : []).flatMap((hint: unknown) => {
    if (typeof hint !== "object" || hint === null) return [];
    const { titel, begruendung, vorschlag } = hint as Record<string, unknown>;
    return text(titel) === ""
      ? []
      : [{ titel: text(titel), begruendung: text(begruendung), vorschlag: text(vorschlag) }];
  });
}

const CARD = "flex flex-col gap-3 rounded-lg border bg-card p-3";
const SMALL_HEADING = "font-sans text-xs font-semibold";

/**
 * "Risiko-Check" (K15): two or three stumbling blocks, each with why and what to do. Every
 * hint has two ways in its row, "Als Unteraufgabe" and "Als Kommentar"; nothing is taken
 * over by itself. A comment carries the user as its author and begins with "Risiko-Check:" ("Risk check:" in English).
 */
export function RiskView({ task, state, onRetry, onRefine, onClose }: RiskViewProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const view = useRef<HTMLElement>(null);
  const hints =
    state.status === "done"
      ? state.result.hinweise
      : state.status === "running"
        ? arrived(state.text)
        : [];
  return (
    <section ref={view} tabIndex={-1} aria-labelledby={headingId} className={CARD}>
      <h3 id={headingId} className={`${SMALL_HEADING} text-muted-foreground`}>
        {t("ai.risk.title")}
      </h3>
      <p role="status" className={state.status === "running" ? "text-muted-foreground" : "sr-only"}>
        {state.status === "running"
          ? t("ai.working")
          : state.status === "done"
            ? t("ai.risk.done", { count: hints.length })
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
            <Button type="button" variant="secondary" onClick={onClose}>
              {t("common.close")}
            </Button>
          </div>
        </>
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {hints.map((hint, index) => (
              <RiskHint
                // While the answer is written the list only grows at its end.
                key={index}
                task={task}
                hint={hint}
                ready={state.status === "done"}
              />
            ))}
          </ul>
          {state.status === "done" ? (
            <RefineBar
              previous={state.result}
              onRefine={(refine) => {
                onRefine(refine);
                view.current?.focus();
              }}
            />
          ) : null}
          <div>
            <Button type="button" variant="secondary" onClick={onClose}>
              {state.status === "running" ? t("ai.cancel") : t("common.close")}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

/** One hint, and the two ways to keep it. */
function RiskHint({ task, hint, ready }: { task: TaskDetails; hint: Hint; ready: boolean }) {
  const { t } = useTranslation();
  const { add } = useSubtaskMutations(task.id);
  const { create } = useCommentMutations(task.id, task.projectId);
  const [kept, setKept] = useState<{ subtask: boolean; comment: boolean }>({
    subtask: false,
    comment: false,
  });
  const failure = add.error ?? create.error;
  const titleId = useId();
  const comment = [
    t("ai.risk.comment", { title: hint.titel }),
    ...(hint.begruendung ? ["", hint.begruendung] : []),
    ...(hint.vorschlag ? ["", `${t("ai.risk.proposal")}: ${hint.vorschlag}`] : []),
  ].join("\n");
  return (
    <li className="flex flex-col gap-1 border-t pt-3 first:border-t-0 first:pt-0">
      <p id={titleId} className="font-semibold break-words">
        {hint.titel}
      </p>
      {hint.begruendung ? <p className="break-words">{hint.begruendung}</p> : null}
      {hint.vorschlag ? (
        <p className="break-words text-muted-foreground">
          {t("ai.risk.proposal")}: {hint.vorschlag}
        </p>
      ) : null}
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {ready ? (
        <div className="-mx-2 flex flex-wrap gap-x-1">
          <Button
            type="button"
            variant="plain"
            disabled={kept.subtask}
            aria-describedby={titleId}
            loading={add.isPending}
            onClick={() => {
              add.mutate(hint.titel.slice(0, 300), {
                onSuccess: () => {
                  setKept((current) => ({ ...current, subtask: true }));
                },
              });
            }}
          >
            {kept.subtask ? <CheckIcon aria-hidden="true" /> : <ListPlusIcon aria-hidden="true" />}
            {kept.subtask ? t("ai.risk.keptSubtask") : t("ai.risk.asSubtask")}
          </Button>
          <Button
            type="button"
            variant="plain"
            disabled={kept.comment}
            aria-describedby={titleId}
            loading={create.isPending}
            onClick={() => {
              create.mutate(
                { body: comment.slice(0, COMMENT_MAX) },
                {
                  onSuccess: () => {
                    setKept((current) => ({ ...current, comment: true }));
                  },
                },
              );
            }}
          >
            {kept.comment ? (
              <CheckIcon aria-hidden="true" />
            ) : (
              <MessageSquarePlusIcon aria-hidden="true" />
            )}
            {kept.comment ? t("ai.risk.keptComment") : t("ai.risk.asComment")}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
