import {
  type AiMerge,
  type AiRefine,
  DESCRIPTION_MAX,
  hasProjectRole,
  partialJson,
  type TaskDetails,
  type TaskSummary,
} from "@hakerl/shared";
import { useQueryClient } from "@tanstack/react-query";
import { CheckIcon, CircleIcon, XIcon } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { useOfferUndo } from "@/layout/undo-context";
import { useSearch } from "@/search/queries";
import { applyMerge, undoMerge, useBoard, useTask } from "@/tasks/queries";

import { ScanLine } from "./scan-line";
import { mergeable } from "./mergeable";
import { RefineBar } from "./refine-bar";
import type { AiCallState } from "./use-ai-call";

// K14 "Zusammenführen": two tasks become one. The proposal of the AI is shown next to both
// tasks and can be edited; only "Zusammenführen" changes anything (K5), and "Rückgängig"
// puts both back (G5). The rules are checked at the server (apps/api/src/tasks/merge.service.ts).

/** The two tasks of a merge, and where the focus goes when the preview closes. */
export interface MergePair {
  readonly targetId: string;
  readonly sourceId: string;
  readonly returnFocus: (() => HTMLElement | null) | undefined;
}

/** What has arrived of the proposal while it is written: the title, to show that it works. */
function arrivedTitle(written: string): string {
  const value = partialJson(written);
  const title =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)["titel"]
      : undefined;
  return typeof title === "string" ? title : "";
}

const SMALL_HEADING = "font-sans text-xs font-semibold";

/** One of the two tasks, as it is now: title, description and checklist. */
function TaskSide({ label, task }: { label: string; task: TaskDetails | undefined }) {
  const { t } = useTranslation();
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2 rounded-lg bg-well p-3">
      <p className="text-sm text-muted-foreground">{label}</p>
      <h3 id={headingId} className="font-semibold break-words">
        {task?.title ?? t("common.loading")}
      </h3>
      {task?.description ? (
        <p className="line-clamp-4 break-words whitespace-pre-wrap text-muted-foreground">
          {task.description}
        </p>
      ) : null}
      {task && task.subtasks.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {task.subtasks.map((subtask) => (
            <li key={subtask.id} className="flex items-start gap-2">
              {subtask.done ? (
                <CheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
              ) : (
                <CircleIcon
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                />
              )}
              <span className={subtask.done ? "text-muted-foreground line-through" : undefined}>
                {subtask.done ? <span className="sr-only">{t("merge.doneItem")}: </span> : null}
                {subtask.title}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

interface Draft {
  title: string;
  description: string;
  subtasks: { key: number; title: string; done: boolean }[];
}

/** The proposal as the form starts: the open points stand at the end of the description. */
function draftOf(proposal: AiMerge, openPoints: string): Draft {
  const points =
    proposal.offenePunkte.length > 0
      ? `${openPoints}\n${proposal.offenePunkte.map((point) => `- ${point}`).join("\n")}`
      : "";
  return {
    title: proposal.titel,
    description: [proposal.beschreibung, points].filter(Boolean).join("\n\n"),
    subtasks: proposal.unteraufgaben.map((subtask, key) => ({
      key,
      title: subtask.titel,
      done: subtask.erledigt,
    })),
  };
}

interface MergeDialogProps {
  pair: MergePair;
  state: AiCallState<AiMerge>;
  onRetry: () => void;
  /** Asks again, with a wish (K9) or without one. */
  onRefine: (refine: AiRefine | null) => void;
  onClose: () => void;
}

export function MergeDialog({ pair, state, onRetry, onRefine, onClose }: MergeDialogProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const offerUndo = useOfferUndo();
  const target = useTask(pair.targetId).data;
  const source = useTask(pair.sourceId).data;
  const proposalRef = useRef<HTMLElement>(null);
  const proposalHeading = useId();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  // The form starts from the proposal once it is there; afterwards it is the user's. A new
  // proposal ("Nachschärfen", K9) starts it anew.
  const result = state.status === "done" ? state.result : null;
  const [draftFrom, setDraftFrom] = useState<AiMerge | null>(null);
  if (result !== draftFrom) {
    setDraftFrom(result);
    setDraft(result ? draftOf(result, t("merge.openPoints")) : null);
  }
  const sourceTitle = source?.title ?? "";
  const targetTitle = target?.title ?? "";
  const valid =
    draft !== null &&
    draft.title.trim() !== "" &&
    draft.subtasks.every((subtask) => subtask.title.trim() !== "");

  const submit = () => {
    if (!draft || !valid || pending) return;
    setPending(true);
    setFailure(null);
    applyMerge(queryClient, pair.targetId, pair.sourceId, {
      title: draft.title.trim(),
      description: draft.description,
      subtasks: draft.subtasks.map(({ title, done }) => ({ title: title.trim(), done })),
    }).then(
      ({ task, undo }) => {
        onClose();
        offerUndo({
          text: t("merge.merged", { title: task.title }),
          undo: () => undoMerge(queryClient, pair.targetId, pair.sourceId, undo),
        });
      },
      (error: unknown) => {
        setPending(false);
        setFailure(error);
      },
    );
  };

  const update = (change: (draft: Draft) => Draft) => {
    setDraft((current) => (current ? change(current) : current));
  };

  let proposal: ReactNode;
  if (state.status === "failed") {
    proposal = (
      <>
        <FormError message={errorMessage(t, state.error)} />
        <div>
          <Button type="button" variant="secondary" onClick={onRetry}>
            {t("ai.retry")}
          </Button>
        </div>
      </>
    );
  } else if (draft === null) {
    const title = state.status === "running" ? arrivedTitle(state.text) : "";
    proposal = (
      <>
        {state.status === "running" ? <ScanLine within={proposalRef} /> : null}
        <p className="text-muted-foreground">{t("ai.working")}</p>
        {title ? <p className="font-semibold break-words">{title}</p> : null}
      </>
    );
  } else {
    proposal = (
      <>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${proposalHeading}-title`} className="field-label">
            {t("merge.titleField")}
          </label>
          <Input
            id={`${proposalHeading}-title`}
            maxLength={300}
            value={draft.title}
            onChange={(event) => {
              const title = event.target.value;
              update((current) => ({ ...current, title }));
            }}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${proposalHeading}-description`} className="field-label">
            {t("merge.descriptionField")}
          </label>
          <Textarea
            id={`${proposalHeading}-description`}
            rows={6}
            maxLength={DESCRIPTION_MAX}
            value={draft.description}
            onChange={(event) => {
              const description = event.target.value;
              update((current) => ({ ...current, description }));
            }}
          />
        </div>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="field-label mb-1.5">{t("merge.subtasks")}</legend>
          {draft.subtasks.length === 0 ? (
            <p className="text-muted-foreground">{t("merge.noSubtasks")}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {draft.subtasks.map((subtask, index) => {
                const number = index + 1;
                const set = (change: Partial<Draft["subtasks"][number]>) => {
                  update((current) => ({
                    ...current,
                    subtasks: current.subtasks.map((entry) =>
                      entry.key === subtask.key ? { ...entry, ...change } : entry,
                    ),
                  }));
                };
                return (
                  <li key={subtask.key} className="flex items-center gap-2">
                    <span className="grid size-11 shrink-0 place-items-center">
                      <Checkbox
                        aria-label={t("merge.subtaskDone", { number })}
                        checked={subtask.done}
                        onChange={(event) => {
                          set({ done: event.target.checked });
                        }}
                      />
                    </span>
                    <Input
                      aria-label={t("merge.subtaskTitle", { number })}
                      maxLength={300}
                      value={subtask.title}
                      onChange={(event) => {
                        set({ title: event.target.value });
                      }}
                    />
                    <Button
                      type="button"
                      variant="icon"
                      aria-label={t("merge.removeSubtask", { number })}
                      onClick={() => {
                        update((current) => ({
                          ...current,
                          subtasks: current.subtasks.filter((entry) => entry.key !== subtask.key),
                        }));
                      }}
                    >
                      <XIcon aria-hidden="true" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>
        {result ? (
          <RefineBar
            previous={result}
            onRefine={(refine) => {
              onRefine(refine);
              proposalRef.current?.focus();
            }}
          />
        ) : null}
      </>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      title={t("merge.title")}
      {...(sourceTitle && targetTitle
        ? { description: t("merge.description", { source: sourceTitle, target: targetTitle }) }
        : {})}
      {...(pair.returnFocus ? { returnFocus: pair.returnFocus } : {})}
      className="md:top-[6vh] md:max-h-[88vh] md:w-[min(60rem,calc(100vw-4rem))]"
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          <TaskSide label={t("merge.target")} task={target} />
          <TaskSide label={t("merge.source")} task={source} />
        </div>
        <section
          ref={proposalRef}
          // Takes the focus when "Nachschärfen" goes away with what it did.
          tabIndex={-1}
          aria-labelledby={proposalHeading}
          aria-busy={state.status === "running"}
          className="flex flex-col gap-3"
        >
          <h3 id={proposalHeading} className={`${SMALL_HEADING} text-muted-foreground`}>
            {t("merge.proposal")}
          </h3>
          <p role="status" className="sr-only">
            {state.status === "done" ? t("merge.ready") : ""}
          </p>
          {proposal}
        </section>
      </div>
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {draft ? (
        <p className="text-muted-foreground">{t("merge.hint", { source: sourceTitle })}</p>
      ) : null}
      <DialogActions>
        <Button type="button" variant="secondary" disabled={pending} onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button type="button" loading={pending} disabled={!valid} onClick={submit}>
          {t("merge.submit")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

interface MergePickerProps {
  /** The task that stays: the one whose menu was used. */
  task: TaskDetails;
  onPick: (sourceId: string) => void;
  onClose: () => void;
  returnFocus?: () => HTMLElement | null;
}

/**
 * "Zusammenführen mit …" from the menu of a task: the search for the second task. Without a
 * search text it offers the other open tasks of the same project.
 */
export function MergePicker({ task, onPick, onClose, returnFocus }: MergePickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const search = useSearch(query);
  const board = useBoard(task.projectId).data;
  const searching = query.trim().length >= 2;
  const fits = (entry: TaskSummary) => entry.id !== task.id && mergeable(entry);
  const choices: { id: string; title: string; place: string }[] = searching
    ? (search.data?.tasks ?? [])
        .map((hit) => hit.task)
        .filter((entry) => fits(entry) && hasProjectRole(entry.role, "EDIT"))
        .map((entry) => ({ id: entry.id, title: entry.title, place: entry.projectName }))
    : (board?.tasks ?? [])
        .filter(fits)
        .map((entry) => ({ id: entry.id, title: entry.title, place: task.projectName }));
  const listId = useId();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("merge.pick.title")}
      description={t("merge.pick.description", { title: task.title })}
      initialFocus={field}
      {...(returnFocus ? { returnFocus } : {})}
    >
      <Input
        ref={field}
        type="search"
        aria-label={t("merge.pick.search")}
        aria-controls={listId}
        placeholder={t("merge.pick.search")}
        maxLength={100}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
        }}
      />
      <p className="text-muted-foreground">{t("merge.pick.hint")}</p>
      <ul id={listId} aria-label={t("merge.pick.results")} className="flex flex-col gap-1">
        {choices.map((choice) => (
          <li key={choice.id}>
            <button
              type="button"
              className="flex min-h-11 w-full flex-col items-start justify-center rounded-md px-3 py-1.5 text-left hover:bg-well focus-visible:outline-2 focus-visible:outline-primary"
              onClick={() => {
                onPick(choice.id);
              }}
            >
              <span className="font-medium break-words">{choice.title}</span>
              <span className="text-sm text-muted-foreground">{choice.place}</span>
            </button>
          </li>
        ))}
      </ul>
      {choices.length === 0 && (!searching || search.isSuccess) ? (
        <p role="status" className="text-muted-foreground">
          {t("merge.pick.none")}
        </p>
      ) : null}
    </Dialog>
  );
}
