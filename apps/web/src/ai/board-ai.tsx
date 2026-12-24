import {
  addDays,
  AI_EXTEND_WISH_MAX,
  type AiExtend,
  type AiProjectStatus,
  type AiRefine,
  type ApplyExtendRequest,
  type CreatedFromDrafts,
  isCalendarDate,
  partialJson,
  type ProjectInfo,
} from "@hakerl/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRightIcon, ImageIcon, SparklesIcon } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { CopyButton } from "@/components/copy-button";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Checkbox, Segmented } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-field";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useOpenCapture } from "@/layout/shell-context";
import { useToday } from "@/lib/use-today";
import { useBoard } from "@/tasks/queries";

import { arrivedTitles } from "./arrived-titles";
import { linesOf } from "./plan-text";
import { useAiStatus } from "./queries";
import { RefineBar } from "./refine-bar";
import { useAiCall } from "./use-ai-call";

/** What one task takes, as the server checks it (applyExtendRequestSchema). */
const MAX_SUBTASKS = 30;
const MAX_TITLE = 300;

type Part = "extend" | "status";

/**
 * "KI" in the header of a project or list that exists (V67): "Aufgaben ergänzen" (K18) and
 * "Stand" (K19) for the whole board, not for one card. Shown while the AI is on for the
 * installation and for this project. The inbox has "Aus Text oder Bild" instead.
 */
export function BoardAi({ project, canEdit }: { project: ProjectInfo; canEdit: boolean }) {
  const { t } = useTranslation();
  const offered = project.kind !== "INBOX";
  const status = useAiStatus(project.id, offered);
  const [open, setOpen] = useState(false);
  const blocked = status.data?.blockedBy;
  const off = !status.data || blocked === "OFF" || blocked === "PROJECT_OFF";
  // A dialog that is open stays: what is in it is by now the user's own text.
  if (!offered || (off && !open)) return null;
  return (
    <>
      <Button
        type="button"
        variant="plain"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
        }}
      >
        <SparklesIcon aria-hidden="true" />
        {t("ai.title")}
      </Button>
      {open ? (
        <BoardAiDialog
          project={project}
          canEdit={canEdit}
          limit={blocked === "BUDGET" || blocked === "DAILY_LIMIT" ? blocked : null}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

function BoardAiDialog({
  project,
  canEdit,
  limit,
  onClose,
}: {
  project: ProjectInfo;
  canEdit: boolean;
  limit: "BUDGET" | "DAILY_LIMIT" | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [part, setPart] = useState<Part>(canEdit ? "extend" : "status");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t(project.kind === "LIST" ? "ai.board.titleList" : "ai.board.title")}
      description={t(part === "extend" ? "ai.board.extendHint" : "ai.board.statusHint")}
      className="md:top-[6vh] md:max-h-[88vh] md:w-[min(42rem,calc(100vw-4rem))]"
    >
      {canEdit ? (
        <Segmented<Part>
          name="ki-teil"
          aria-label={t("ai.board.parts")}
          className="self-start"
          value={part}
          onValueChange={setPart}
          options={[
            { value: "extend", label: t("ai.board.extend") },
            { value: "status", label: t("ai.board.status") },
          ]}
        />
      ) : null}
      {/* Both stay while the dialog is open: looking at the other one ends no call. */}
      {canEdit ? (
        <div hidden={part !== "extend"}>
          <Extend project={project} limit={limit} onClose={onClose} />
        </div>
      ) : null}
      <div hidden={part !== "status"}>
        <Status project={project} limit={limit} onClose={onClose} />
      </div>
    </Dialog>
  );
}

interface PartProps {
  project: ProjectInfo;
  limit: "BUDGET" | "DAILY_LIMIT" | null;
  onClose: () => void;
}

/** The AI writes: said once in words; what has arrived stands below, with "Abbrechen". */
function Working({ children, onCancel }: { children: ReactNode; onCancel: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="text-muted-foreground">
        {t("ai.working")}
      </p>
      {children}
      <DialogActions>
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t("ai.cancel")}
        </Button>
      </DialogActions>
    </div>
  );
}

/** "Aufgaben ergänzen" (K18): a wish, or none; then the proposals to edit and to choose from. */
function Extend({ project, limit, onClose }: PartProps) {
  const { t } = useTranslation();
  const call = useAiCall<AiExtend>();
  const openCapture = useOpenCapture();
  const [wish, setWish] = useState("");
  const [created, setCreated] = useState(0);
  // Takes the focus when what had it goes: after "Nachschärfen", "Verwerfen" and "Anlegen".
  const view = useRef<HTMLDivElement>(null);
  const wishId = useId();
  const noticeId = useId();
  const { state } = call;
  const start = (refine: AiRefine | null = null) => {
    setCreated(0);
    call.start(`/ai/projects/${project.id}/extend`, {
      wish: wish.trim(),
      ...(refine ? { refine } : {}),
    });
  };
  const stop = () => {
    call.reset();
    view.current?.focus();
  };

  let body;
  if (state.status === "running") {
    body = (
      <Working onCancel={stop}>
        <ol className="list-decimal pl-5">
          {arrivedTitles(state.text).map((title, index) => (
            // While the answer is written the list only grows at its end.
            <li key={index} className="break-words">
              {title}
            </li>
          ))}
        </ol>
      </Working>
    );
  } else if (state.status === "done") {
    body = (
      <Proposals
        project={project}
        proposal={state.result}
        onCreated={(count) => {
          setCreated(count);
          setWish("");
          stop();
        }}
        onDiscard={stop}
        refine={
          <RefineBar
            previous={{
              // The model knows the columns by their names, not by their ids.
              aufgaben: state.result.aufgaben.map(({ titel, beschreibung, unteraufgaben }) => ({
                titel,
                beschreibung,
                unteraufgaben,
              })),
            }}
            onRefine={(refine) => {
              start(refine);
              view.current?.focus();
            }}
          />
        }
      />
    );
  } else {
    body = (
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (limit === null) start();
        }}
      >
        {created > 0 ? (
          <p role="status" className="font-medium">
            {t("ai.board.created", { count: created })}
          </p>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={wishId} className="field-label">
            {t("ai.board.wish")}
          </label>
          <Textarea
            id={wishId}
            rows={3}
            maxLength={AI_EXTEND_WISH_MAX}
            aria-describedby={`${wishId}-hint`}
            value={wish}
            onChange={(event) => {
              setWish(event.target.value);
            }}
          />
          <p id={`${wishId}-hint`} className="text-sm text-muted-foreground">
            {t("ai.board.wishHint")}
          </p>
        </div>
        {state.status === "failed" ? <FormError message={errorMessage(t, state.error)} /> : null}
        {limit ? <p>{t(`ai.blocked.${limit}`)}</p> : null}
        <DialogActions>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              onClose();
              openCapture({ projectId: project.id });
            }}
          >
            <ImageIcon aria-hidden="true" />
            {t("capture.openShort")}
          </Button>
          {limit ? null : (
            <Button type="submit" aria-describedby={noticeId}>
              <SparklesIcon aria-hidden="true" />
              {t("ai.board.propose")}
            </Button>
          )}
        </DialogActions>
        <p id={noticeId} className="text-sm text-muted-foreground">
          {t("ai.board.notice")}
        </p>
      </form>
    );
  }
  return (
    <div ref={view} tabIndex={-1}>
      {body}
    </div>
  );
}

interface Row {
  keep: boolean;
  title: string;
  description: string;
  columnId: string;
  /** "YYYY-MM-DD", or empty without a date. */
  due: string;
  /** One checklist item per line. */
  subtasks: string;
}

/** The proposed tasks, to edit and to choose from; "3 Aufgaben anlegen" creates them. */
function Proposals({
  project,
  proposal,
  onCreated,
  onDiscard,
  refine,
}: {
  project: ProjectInfo;
  proposal: AiExtend;
  onCreated: (count: number) => void;
  onDiscard: () => void;
  /** "Nachschärfen" and "Neu erzeugen" (K9). */
  refine: ReactNode;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const today = useToday();
  const board = useBoard(project.id);
  const columns = (board.data?.columns ?? []).filter((column) => !column.done);
  const hintId = useId();
  const [rows, setRows] = useState<Row[]>(() =>
    proposal.aufgaben.map((task) => ({
      keep: true,
      title: task.titel,
      description: task.beschreibung,
      columnId: task.spalteId,
      due: task.faelligInTagen === null ? "" : addDays(today, task.faelligInTagen),
      subtasks: task.unteraufgaben.join("\n"),
    })),
  );
  const create = useMutation({
    mutationFn: (body: ApplyExtendRequest) =>
      api<CreatedFromDrafts>(`/ai/projects/${project.id}/extend/apply`, { method: "POST", body }),
    onSuccess: () =>
      Promise.all(
        [["board"], ["views"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ),
  });
  const kept = rows.filter((row) => row.keep && row.title.trim() !== "");
  const set = (index: number, change: Partial<Row>) => {
    setRows((current) =>
      current.map((row, place) => (place === index ? { ...row, ...change } : row)),
    );
  };
  /** What the server would refuse, said here before the request is sent. */
  const problemOf = (): string | null => {
    for (const [index, row] of rows.entries()) {
      if (!kept.includes(row)) continue;
      const number = index + 1;
      if (row.due !== "" && !isCalendarDate(row.due)) {
        return t("ai.project.taskDateInvalid", { number });
      }
      const lines = linesOf(row.subtasks);
      if (lines.length > MAX_SUBTASKS) {
        return t("ai.project.tooManySubtasks", { number, count: lines.length, max: MAX_SUBTASKS });
      }
      if (lines.some((line) => line.length > MAX_TITLE)) {
        return t("ai.project.subtaskTooLong", { number, max: MAX_TITLE });
      }
    }
    return null;
  };
  const problem = problemOf();

  if (rows.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <p role="status">{t("ai.board.none")}</p>
        {refine}
        <DialogActions>
          <Button type="button" variant="secondary" onClick={onDiscard}>
            {t("capture.again")}
          </Button>
        </DialogActions>
      </div>
    );
  }
  return (
    <form
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (kept.length === 0 || problem !== null || create.isPending) return;
        create.mutate(
          {
            tasks: kept.map((row) => ({
              title: row.title.trim(),
              description: row.description.trim(),
              columnId: row.columnId,
              due: row.due || null,
              subtasks: linesOf(row.subtasks),
            })),
          },
          {
            onSuccess: (done) => {
              onCreated(done.count);
            },
          },
        );
      }}
    >
      <p role="status" className="text-muted-foreground">
        {t("ai.board.found", { count: rows.length })}
      </p>
      <ul className="flex flex-col gap-2">
        {rows.map((row, index) => {
          const number = index + 1;
          return (
            <li key={index} className="flex flex-col gap-2 rounded-lg border p-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  aria-label={t("capture.keep", { number })}
                  checked={row.keep}
                  onChange={(event) => {
                    set(index, { keep: event.target.checked });
                  }}
                />
                <Input
                  aria-label={t("capture.taskTitle", { number })}
                  className="min-w-0 flex-1"
                  disabled={!row.keep}
                  maxLength={MAX_TITLE}
                  value={row.title}
                  onChange={(event) => {
                    set(index, { title: event.target.value });
                  }}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {/* One open column is no choice: a list has only that. */}
                {columns.length > 1 ? (
                  <Select
                    aria-label={t("ai.project.taskColumn", { number })}
                    className="w-auto max-w-full min-w-36"
                    disabled={!row.keep}
                    value={row.columnId}
                    onValueChange={(columnId) => {
                      set(index, { columnId });
                    }}
                    options={columns.map((column) => ({ value: column.id, label: column.name }))}
                  />
                ) : null}
                <DateField
                  aria-label={t("capture.taskDue", { number })}
                  className="w-auto min-w-44"
                  disabled={!row.keep}
                  value={row.due}
                  onChange={(due) => {
                    set(index, { due });
                  }}
                />
              </div>
              <details className="group">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm font-medium">
                  <ChevronRightIcon
                    aria-hidden="true"
                    className="size-4 shrink-0 group-open:rotate-90"
                  />
                  {t("ai.project.more", { count: linesOf(row.subtasks).length })}
                </summary>
                <div className="flex flex-col gap-2 pb-1">
                  <Textarea
                    aria-label={t("capture.taskDescription", { number })}
                    rows={2}
                    disabled={!row.keep}
                    maxLength={4000}
                    value={row.description}
                    onChange={(event) => {
                      set(index, { description: event.target.value });
                    }}
                  />
                  <Textarea
                    aria-label={t("ai.project.taskSubtasks", { number })}
                    aria-describedby={hintId}
                    rows={Math.min(8, Math.max(2, row.subtasks.split("\n").length + 1))}
                    disabled={!row.keep}
                    value={row.subtasks}
                    onChange={(event) => {
                      set(index, { subtasks: event.target.value });
                    }}
                  />
                </div>
              </details>
            </li>
          );
        })}
      </ul>
      <p id={hintId} className="text-sm text-muted-foreground">
        {t("ai.board.subtasksHint")}
      </p>
      {refine}
      <FormError message={create.error ? errorMessage(t, create.error) : problem} />
      <DialogActions>
        <Button type="button" variant="secondary" onClick={onDiscard}>
          {t("ai.discard")}
        </Button>
        <Button
          type="submit"
          disabled={kept.length === 0 || problem !== null}
          loading={create.isPending}
        >
          {t("capture.create", { count: kept.length })}
        </Button>
      </DialogActions>
    </form>
  );
}

/** What has arrived of the report while it is written. */
function arrivedStatus(written: string): AiProjectStatus {
  const value = partialJson(written);
  const report = typeof value === "object" && value !== null ? value : {};
  const texts = (key: string): string[] => {
    const list = (report as Record<string, unknown>)[key];
    return (Array.isArray(list) ? list : []).filter(
      (entry): entry is string => typeof entry === "string" && entry !== "",
    );
  };
  const stand = (report as Record<string, unknown>)["stand"];
  return {
    stand: typeof stand === "string" ? stand : "",
    auffaelligkeiten: texts("auffaelligkeiten"),
    naechsteSchritte: texts("naechsteSchritte"),
  };
}

/** "Stand" (K19): how the project stands, to read and to copy. Nothing is changed or kept. */
function Status({ project, limit, onClose }: PartProps) {
  const { t } = useTranslation();
  const call = useAiCall<AiProjectStatus>();
  const view = useRef<HTMLDivElement>(null);
  const noticeId = useId();
  const { state } = call;
  const start = (refine: AiRefine | null = null) => {
    call.start(`/ai/projects/${project.id}/status`, refine ? { refine } : {});
    view.current?.focus();
  };
  let body;
  if (state.status === "running") {
    body = (
      <Working
        onCancel={() => {
          call.reset();
          view.current?.focus();
        }}
      >
        <Report report={arrivedStatus(state.text)} />
      </Working>
    );
  } else if (state.status === "done") {
    const report = state.result;
    const block = (title: string, points: readonly string[]) =>
      points.length > 0 ? [[title, ...points.map((point) => `- ${point}`)].join("\n")] : [];
    body = (
      <div className="flex flex-col gap-4">
        <p role="status" className="sr-only">
          {t("ai.board.statusDone")}
        </p>
        <Report report={report} />
        <RefineBar previous={report} onRefine={start} />
        <DialogActions>
          <CopyButton
            what={t("ai.board.status")}
            value={[
              report.stand,
              ...block(t("ai.board.noticed"), report.auffaelligkeiten),
              ...block(t("ai.board.next"), report.naechsteSchritte),
            ].join("\n\n")}
          />
          <Button type="button" variant="secondary" onClick={onClose}>
            {t("common.close")}
          </Button>
        </DialogActions>
      </div>
    );
  } else {
    body = (
      <div className="flex flex-col gap-4">
        {state.status === "failed" ? <FormError message={errorMessage(t, state.error)} /> : null}
        {limit ? <p>{t(`ai.blocked.${limit}`)}</p> : null}
        <DialogActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t("common.close")}
          </Button>
          {limit ? null : (
            <Button
              type="button"
              aria-describedby={noticeId}
              onClick={() => {
                start();
              }}
            >
              <SparklesIcon aria-hidden="true" />
              {t("ai.board.describe")}
            </Button>
          )}
        </DialogActions>
        <p id={noticeId} className="text-sm text-muted-foreground">
          {t("ai.board.notice")}
        </p>
      </div>
    );
  }
  return (
    <div ref={view} tabIndex={-1}>
      {body}
    </div>
  );
}

function Report({ report }: { report: AiProjectStatus }) {
  const { t } = useTranslation();
  const points = (title: string, entries: readonly string[]) =>
    entries.length > 0 ? (
      <section className="flex flex-col gap-1">
        <h3 className="font-semibold">{title}</h3>
        <ul className="flex list-disc flex-col gap-1 pl-5">
          {entries.map((entry, index) => (
            <li key={index} className="break-words">
              {entry}
            </li>
          ))}
        </ul>
      </section>
    ) : null;
  return (
    <div className="flex flex-col gap-4">
      {report.stand ? <p className="break-words whitespace-pre-line">{report.stand}</p> : null}
      {points(t("ai.board.noticed"), report.auffaelligkeiten)}
      {points(t("ai.board.next"), report.naechsteSchritte)}
    </div>
  );
}
