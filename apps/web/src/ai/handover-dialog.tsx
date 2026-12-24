import type {
  AiHandover,
  AiHandoverContext,
  ApplyHandoverRequest,
  HandedOver,
  UserSummary,
  ViewTask,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { CopyButton } from "@/components/copy-button";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { describeDay } from "@/lib/day-text";
import { useToday } from "@/lib/use-today";

import { ScanLine } from "./scan-line";
import { useAiCall } from "./use-ai-call";

// K16 "Übergabe": to whom, and optionally the days of the absence; then the report of the AI
// to edit, grouped by project, with "Kopieren" and "Übergeben". The report is never stored.
// The rules at the server are tested in apps/api/test/ai-handover.http.spec.ts.

interface Row {
  readonly task: ViewTask;
  /** The project keeps the AI out: the texts are the user's own. */
  readonly titleOnly: boolean;
  keep: boolean;
  state: string;
  nextStep: string;
}

interface Draft {
  summary: string;
  rows: Row[];
}

const draftOf = (report: AiHandover): Draft => ({
  summary: report.summary,
  rows: [
    ...report.entries.map((entry) => ({ ...entry, titleOnly: false, keep: true })),
    ...report.titleOnly.map((entry) => ({ ...entry, titleOnly: true, keep: true })),
  ],
});

/** The rows by project, in the order they come. */
function byProject<T extends { task: ViewTask }>(rows: readonly T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.task.projectName) ?? [];
    group.push(row);
    groups.set(row.task.projectName, group);
  }
  return [...groups.entries()];
}

const GROUP_HEADING = "font-semibold";

export function HandoverDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const people = useQuery({
    queryKey: ["ai", "handover", "people"],
    queryFn: () => api<UserSummary[]>("/ai/handover/people"),
  });
  const call = useAiCall<AiHandover>();
  const [deputyId, setDeputyId] = useState("");
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const deputyField = useId();
  const noticeId = useId();
  const state = call.state;
  // What the report is about arrives ahead of it, and stays with the finished report.
  const context =
    state.status === "running" || state.status === "done"
      ? ((state.context as AiHandoverContext | undefined) ?? null)
      : null;
  if (state.status === "done" && draft === null) setDraft(draftOf(state.result));

  const hand = useMutation({
    mutationFn: (request: ApplyHandoverRequest) =>
      api<HandedOver>("/ai/handover/apply", { method: "POST", body: request }),
    onSuccess: () => {
      // Comments and responsible people changed on the tasks.
      void Promise.all(
        [["task"], ["board"], ["views"]].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
    },
  });

  const deputy = context?.deputy ?? people.data?.find((person) => person.id === deputyId);
  const chosen = draft?.rows.filter((row) => row.keep) ?? [];
  const today = useToday();
  const day = (value: string) => describeDay(value, "", today, i18n.language, t);
  const period =
    from && until
      ? t("handover.period", { from: day(from), until: day(until) })
      : from
        ? t("handover.periodFrom", { from: day(from) })
        : until
          ? t("handover.periodUntil", { until: day(until) })
          : "";
  const reportText = draft
    ? [
        [t("handover.reportTitle", { name: deputy?.name ?? "" }), period].filter(Boolean).join(" "),
        draft.summary,
        ...byProject(chosen).map(([project, rows]) =>
          [
            project,
            ...rows.map((row) =>
              [
                `- ${row.task.title}`,
                row.state ? `  ${t("handover.state")}: ${row.state}` : "",
                row.nextStep ? `  ${t("handover.nextStep")}: ${row.nextStep}` : "",
              ]
                .filter(Boolean)
                .join("\n"),
            ),
          ].join("\n"),
        ),
      ]
        .filter(Boolean)
        .join("\n\n")
    : "";

  const ask = () => {
    if (!deputyId) return;
    setDraft(null);
    call.start("/ai/handover", { deputyId, from: from || null, until: until || null });
  };
  const set = (index: number, change: Partial<Row>) => {
    setDraft((current) =>
      current
        ? {
            ...current,
            rows: current.rows.map((row, place) => (place === index ? { ...row, ...change } : row)),
          }
        : current,
    );
  };

  let body;
  if (hand.isSuccess) {
    body = (
      <p role="status" className="font-medium">
        {t("handover.done", { count: hand.data.count, name: hand.data.deputy.name })}
      </p>
    );
  } else if (state.status === "idle" || state.status === "failed") {
    body = (
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          ask();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor={deputyField} className="field-label">
            {t("handover.deputy")}
          </label>
          <Select
            id={deputyField}
            value={deputyId}
            onValueChange={setDeputyId}
            placeholder={t("handover.choose")}
            options={(people.data ?? []).map((person) => ({
              value: person.id,
              label: person.name,
            }))}
          />
          {people.isSuccess && people.data.length === 0 ? (
            <p className="text-muted-foreground">{t("handover.nobody")}</p>
          ) : null}
        </div>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="field-label mb-1.5">{t("handover.when")}</legend>
          <div className="flex flex-wrap gap-2">
            <DateField
              aria-label={t("handover.from")}
              placeholder={t("handover.from")}
              className="w-auto min-w-44"
              value={from}
              onChange={(date) => {
                setFrom(date);
              }}
            />
            <DateField
              aria-label={t("handover.until")}
              placeholder={t("handover.until")}
              className="w-auto min-w-44"
              value={until}
              min={from || undefined}
              onChange={(date) => {
                setUntil(date);
              }}
            />
          </div>
        </fieldset>
        {state.status === "failed" ? <FormError message={errorMessage(t, state.error)} /> : null}
        <DialogActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" aria-describedby={noticeId} disabled={!deputyId}>
            {t("handover.start")}
          </Button>
        </DialogActions>
        <p id={noticeId} className="text-sm text-muted-foreground">
          {t("ai.notice")}
        </p>
      </form>
    );
  } else if (state.status === "running" || draft === null) {
    body = (
      <>
        <ScanLine within={area} />
        <p role="status" className="text-muted-foreground">
          {t("ai.working")}
        </p>
        <DialogActions>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              call.reset();
            }}
          >
            {t("ai.cancel")}
          </Button>
        </DialogActions>
      </>
    );
  } else {
    const groups = byProject(draft.rows.map((row, index) => ({ ...row, index })));
    body = (
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (chosen.length === 0 || hand.isPending || !deputy) return;
          hand.mutate({
            deputyId: deputy.id,
            tasks: chosen.map((row) => ({
              taskId: row.task.id,
              state: row.state.trim(),
              nextStep: row.nextStep.trim(),
            })),
          });
        }}
      >
        <p role="status" className="sr-only">
          {t("handover.ready")}
        </p>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${noticeId}-summary`} className="field-label">
            {t("handover.summary")}
          </label>
          <Textarea
            id={`${noticeId}-summary`}
            rows={3}
            maxLength={4000}
            value={draft.summary}
            onChange={(event) => {
              const summary = event.target.value;
              setDraft((current) => (current ? { ...current, summary } : current));
            }}
          />
        </div>
        {groups.map(([project, rows]) => (
          <section key={project} aria-label={project} className="flex flex-col gap-2">
            <h3 className={GROUP_HEADING}>{project}</h3>
            <ul className="flex flex-col gap-2">
              {rows.map((row) => (
                <li key={row.task.id} className="flex flex-col gap-2 rounded-lg border bg-card p-3">
                  <label className="flex min-h-11 cursor-pointer items-center gap-3">
                    <Checkbox
                      aria-label={t("handover.take", { title: row.task.title })}
                      checked={row.keep}
                      onChange={(event) => {
                        set(row.index, { keep: event.target.checked });
                      }}
                    />
                    <span className="font-medium break-words">{row.task.title}</span>
                  </label>
                  {row.titleOnly ? (
                    <p className="text-sm text-muted-foreground">{t("handover.titleOnly")}</p>
                  ) : null}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input
                      aria-label={t("handover.stateOf", { title: row.task.title })}
                      placeholder={t("handover.state")}
                      maxLength={1000}
                      disabled={!row.keep}
                      value={row.state}
                      onChange={(event) => {
                        set(row.index, { state: event.target.value });
                      }}
                    />
                    <Input
                      aria-label={t("handover.nextStepOf", { title: row.task.title })}
                      placeholder={t("handover.nextStep")}
                      maxLength={1000}
                      disabled={!row.keep}
                      value={row.nextStep}
                      onChange={(event) => {
                        set(row.index, { nextStep: event.target.value });
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {context && context.noAccess.length > 0 ? (
          <section
            aria-label={t("handover.noAccess", { name: deputy?.name ?? "" })}
            className="flex flex-col gap-2"
          >
            <h3 className={GROUP_HEADING}>
              {t("handover.noAccess", { name: deputy?.name ?? "" })}
            </h3>
            <p className="text-sm text-muted-foreground">{t("handover.noAccessHint")}</p>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {context.noAccess.map((task) => (
                <li key={task.id} className="break-words">
                  {task.title}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <FormError message={hand.error ? errorMessage(t, hand.error) : null} />
        <p className="text-sm text-muted-foreground">
          {chosen.length === 0
            ? t("handover.nothingChosen")
            : t("handover.willHand", { count: chosen.length, name: deputy?.name ?? "" })}
        </p>
        <DialogActions>
          <CopyButton value={reportText} what={t("handover.report")} />
          <Button
            type="submit"
            loading={hand.isPending}
            aria-disabled={chosen.length === 0 || undefined}
          >
            {t("handover.submit")}
          </Button>
        </DialogActions>
      </form>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !hand.isPending) onClose();
      }}
      title={t("handover.title")}
      description={t("handover.hint")}
      className="md:top-[6vh] md:max-h-[88vh] md:w-[min(48rem,calc(100vw-4rem))]"
    >
      <div ref={area} className="flex flex-col gap-4">
        {body}
      </div>
    </Dialog>
  );
}
