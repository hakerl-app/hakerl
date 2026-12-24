import {
  addDays,
  AI_PROJECT_TEXT_MAX,
  type AiProjectDraft,
  type AiRefine,
  dateInZone,
  DESCRIPTION_MAX,
  isCalendarDate,
  PROJECT_DRAFT_MAX_TASKS,
  type ProjectVisibility,
} from "@hakerl/shared";
import { ChevronRightIcon, SparklesIcon } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { DateFormField } from "@/components/date-form-field";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { useActiveCustomers, useCreateProjectFromDraft } from "@/projects/queries";
import { Section } from "@/routes/settings/section";

import { linesOf } from "./plan-text";
import { arrivedProject } from "./project-draft-arrived";
import { useAiStatus } from "./queries";
import { RefineBar } from "./refine-bar";
import { type AiCallState, useAiCall } from "./use-ai-call";
import { Checkbox, RadioCard } from "@/components/ui/checkbox";

const AREA = "field field-area w-full";
const SMALL = "text-sm";
const CHECK = "flex min-h-11 min-w-11 cursor-pointer items-center justify-center";
/** What one task takes, as the server checks it (createProjectFromDraftRequestSchema). */
const MAX_SUBTASKS = 30;
const MAX_TITLE = 300;

/**
 * "Mit KI entwerfen" on the page for a new project (K2): the user says in a few sentences
 * what the project is about, the AI drafts columns, tasks, dates and milestones, and the user
 * edits the draft. Nothing exists before "Projekt anlegen" (K5). Shown only while the AI is
 * on (spec 6.2); next to the button stands that text goes to Anthropic (K8).
 */
export function ProjectDraft({
  onOpenChange,
}: {
  /** Told when a draft is on the page, and when it has gone again. */
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const user = useUser();
  const status = useAiStatus();
  const customers = useActiveCustomers();
  const call = useAiCall<AiProjectDraft>();
  const [text, setText] = useState("");
  const [customer, setCustomer] = useState("");
  const [target, setTarget] = useState("");
  const [tried, setTried] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const noticeId = useId();
  const textId = useId();
  const customerId = useId();
  const open = call.state.status !== "idle";
  useEffect(() => {
    onOpenChange(open);
  }, [open, onOpenChange]);
  const sentence = useRef<HTMLParagraphElement>(null);
  /** Set when the draft has closed: the focus goes back to the button, or to the sentence in its place. */
  const focusBack = useRef(false);
  useEffect(() => {
    if (!focusBack.current) return;
    focusBack.current = false;
    (button.current ?? sentence.current)?.focus();
  });
  // After "Nachschärfen" the focus stays at the draft that is written anew (K9).
  const view = useRef<HTMLElement>(null);
  const blockedBy = status.data?.blockedBy;
  const off = !status.data || blockedBy === "OFF" || blockedBy === "PROJECT_OFF";
  const limit = blockedBy === "BUDGET" || blockedBy === "DAILY_LIMIT" ? blockedBy : null;
  // Switched off: nothing of the AI. A draft that is open stays: by now it is the user's own
  // text, and creating the project from it is no AI call.
  if (off && !open) return null;
  const today = dateInZone(new Date(), user.timezone);
  const running = call.state.status === "running";
  const tooShort = text.trim().length < 10;
  // What the server would refuse, said at the field instead.
  const targetProblem =
    target === ""
      ? null
      : !isCalendarDate(target)
        ? t("ai.project.targetInvalid")
        : target < today
          ? t("ai.project.targetPast")
          : null;
  /** Asks for a draft; with `refine` once more about the draft there is, with a wish (K9). */
  const start = (refine: AiRefine | null = null) => {
    setTried(true);
    if (tooShort || targetProblem !== null || running) return;
    call.start("/ai/project", {
      description: text.trim(),
      customerId: customer || null,
      targetDate: target || null,
      ...(refine ? { refine } : {}),
    });
  };

  return (
    <Section title={t("ai.project.title")} hint={t("ai.project.hint")}>
      {off ? null : limit && !open ? (
        <p ref={sentence} tabIndex={-1}>
          {t(`ai.blocked.${limit}`)}
        </p>
      ) : (
        <form
          className="flex max-w-140 flex-col gap-4"
          noValidate
          // One form at a time (V17): while a draft is on the page, this one steps aside and
          // keeps what was typed.
          hidden={open}
          onSubmit={(event) => {
            event.preventDefault();
            start();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={textId} className="field-label">
              {t("ai.project.text")}
            </label>
            <textarea
              id={textId}
              className={AREA}
              rows={4}
              maxLength={AI_PROJECT_TEXT_MAX}
              aria-invalid={tried && tooShort ? true : undefined}
              aria-describedby={`${textId}-hint`}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
            <p
              id={`${textId}-hint`}
              className={
                tried && tooShort
                  ? `${SMALL} font-medium text-destructive`
                  : `${SMALL} text-muted-foreground`
              }
            >
              {t(tried && tooShort ? "ai.project.textError" : "ai.project.textHint")}
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={customerId} className="field-label">
              {t("ai.project.customer")}
            </label>
            <Select
              id={customerId}
              value={customer}
              onValueChange={setCustomer}
              options={[
                { value: "", label: t("projects.noCustomer") },
                ...(customers.data ?? []).map((entry) => ({ value: entry.id, label: entry.name })),
              ]}
            />
          </div>
          <DateFormField
            label={t("ai.project.target")}
            min={today}
            error={tried && targetProblem !== null ? targetProblem : undefined}
            value={target}
            onChange={setTarget}
          />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button
              ref={button}
              type="submit"
              variant="secondary"
              aria-describedby={noticeId}
              // Stays focusable while the answer is written.
              aria-disabled={running || undefined}
            >
              <SparklesIcon aria-hidden="true" />
              {t("ai.project.start")}
            </Button>
            <p id={noticeId} className={`${SMALL} text-muted-foreground`}>
              {t("ai.notice")}
            </p>
          </div>
        </form>
      )}
      {call.state.status === "idle" ? null : (
        <DraftView
          // A new draft starts a new form: the form goes while the AI writes, and nothing of
          // the one before stays.
          ref={view}
          state={call.state}
          customer={customer}
          today={today}
          onRetry={() => {
            start();
          }}
          onRefine={(refine) => {
            start(refine);
            view.current?.focus();
          }}
          onClose={() => {
            call.reset();
            // The focus goes back to where the draft was asked for.
            focusBack.current = true;
          }}
        />
      )}
    </Section>
  );
}

interface DraftViewProps {
  ref: RefObject<HTMLElement | null>;
  state: Exclude<AiCallState<AiProjectDraft>, { status: "idle" }>;
  /** The customer the draft was asked for; the project starts with it. */
  customer: string;
  /** Today on the clocks of the user: the dates of the draft count from here. */
  today: string;
  onRetry: () => void;
  /** Asks again, with a wish (K9) or without one. */
  onRefine: (refine: AiRefine | null) => void;
  onClose: () => void;
}

/** The draft of a project: it builds up while the AI writes; then the user edits it. */
function DraftView({
  ref: view,
  state,
  customer,
  today,
  onRetry,
  onRefine,
  onClose,
}: DraftViewProps) {
  const { t } = useTranslation();
  const headingId = useId();
  return (
    <section
      ref={view}
      // Takes the focus when "Noch einmal versuchen" goes away with what it did.
      tabIndex={-1}
      aria-labelledby={headingId}
      className="flex max-w-3xl flex-col gap-3 rounded-lg border bg-card p-3"
    >
      <h3 id={headingId} className={`font-sans text-xs font-semibold text-muted-foreground`}>
        {t("ai.project.draftTitle")}
      </h3>
      {/* What happens, in words; the text itself is not read out piece by piece. */}
      <p role="status" className={state.status === "running" ? "text-muted-foreground" : "sr-only"}>
        {state.status === "running"
          ? t("ai.working")
          : state.status === "done"
            ? t("ai.project.done")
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
      ) : null}
      {state.status === "running" ? (
        <>
          <Preview written={state.text} today={today} />
          <div>
            <Button type="button" variant="secondary" onClick={onClose}>
              {t("ai.cancel")}
            </Button>
          </div>
        </>
      ) : null}
      {state.status === "done" ? (
        <Editor
          draft={state.result}
          customer={customer}
          today={today}
          onClose={onClose}
          refine={<RefineBar previous={state.result} onRefine={onRefine} />}
        />
      ) : null}
    </section>
  );
}

/** The draft as far as it is written: to read, not to edit yet. */
function Preview({ written, today }: { written: string; today: string }) {
  const { t, i18n } = useTranslation();
  const draft = arrivedProject(written);
  const day = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeZone: "UTC" });
  const part = (title: string, content: ReactNode) => (
    <div className="flex flex-col gap-1">
      <h4 className={`font-sans ${SMALL} font-semibold`}>{title}</h4>
      {content}
    </div>
  );
  return (
    <div className="flex flex-col gap-3">
      {draft.name ? <p className="font-semibold break-words">{draft.name}</p> : null}
      {draft.spalten.length > 0
        ? part(t("ai.project.columns"), <p className="break-words">{draft.spalten.join(" · ")}</p>)
        : null}
      {draft.aufgaben.length > 0
        ? part(
            t("ai.project.tasks"),
            <ol className="list-decimal pl-5">
              {draft.aufgaben.map((task, index) => (
                // While the answer is written the list only grows at its end.
                <li key={index} className="break-words">
                  {task.titel}
                  <span className={`block ${SMALL} text-muted-foreground`}>
                    {[
                      task.spalte,
                      task.faelligInTagen === null
                        ? ""
                        : day.format(
                            new Date(`${addDays(today, task.faelligInTagen)}T00:00:00.000Z`),
                          ),
                    ]
                      .filter((piece) => piece !== "")
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ol>,
          )
        : null}
      {draft.meilensteine.length > 0
        ? part(
            t("ai.project.milestones"),
            <ul className="list-disc pl-5">
              {draft.meilensteine.map((title, index) => (
                <li key={index} className="break-words">
                  {title}
                </li>
              ))}
            </ul>,
          )
        : null}
    </div>
  );
}

interface TaskDraft {
  keep: boolean;
  title: string;
  description: string;
  /** The place of the column among the columns, 0 = first; never the last one. */
  column: number;
  /** "YYYY-MM-DD", or empty without a date. */
  due: string;
  /** One checklist item per line. */
  subtasks: string;
}
interface MilestoneDraft {
  keep: boolean;
  title: string;
  due: string;
}

/** The finished draft, to edit and to choose from; "Projekt anlegen" creates what is kept. */
function Editor({
  draft,
  customer,
  today,
  onClose,
  refine,
}: {
  draft: AiProjectDraft;
  customer: string;
  today: string;
  onClose: () => void;
  /** "Nachschärfen" and "Neu erzeugen" (K9). */
  refine: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateProjectFromDraft();
  const customers = useActiveCustomers();
  const dateOf = (days: number | null) => (days === null ? "" : addDays(today, days));
  const [name, setName] = useState(draft.name);
  const [visibility, setVisibility] = useState<ProjectVisibility>("PRIVATE");
  const [customerOf, setCustomerOf] = useState(customer);
  const [columns, setColumns] = useState<string[]>(() => [...draft.spalten]);
  const [tasks, setTasks] = useState<TaskDraft[]>(() =>
    draft.aufgaben.map((task) => ({
      keep: true,
      title: task.titel,
      description: task.beschreibung,
      column: Math.max(0, draft.spalten.slice(0, -1).indexOf(task.spalte)),
      due: dateOf(task.faelligInTagen),
      subtasks: task.unteraufgaben.join("\n"),
    })),
  );
  const [milestones, setMilestones] = useState<MilestoneDraft[]>(() =>
    draft.meilensteine.map((milestone) => ({
      keep: true,
      title: milestone.titel,
      due: dateOf(milestone.faelligInTagen),
    })),
  );
  const noteId = useId();
  const customerId = useId();

  const kept = (entry: { keep: boolean; title: string }) => entry.keep && entry.title.trim() !== "";
  const keptTasks = tasks.filter(kept);
  const keptMilestones = milestones.filter(kept);
  const badDate = (value: string) => value !== "" && !isCalendarDate(value);
  /**
   * What stands in the way of creating the project, in words: everything the server would
   * refuse is said here, at the place it concerns, before the request is sent.
   */
  const problemOf = (): string | null => {
    if (name.trim() === "") return t("ai.project.nameMissing");
    if (columns.some((column) => column.trim() === "")) return t("ai.project.columnMissing");
    if (keptTasks.length + keptMilestones.length > PROJECT_DRAFT_MAX_TASKS) {
      return t("ai.project.tooMany", { count: PROJECT_DRAFT_MAX_TASKS });
    }
    for (const [index, task] of tasks.entries()) {
      if (!kept(task)) continue;
      const number = index + 1;
      if (badDate(task.due)) return t("ai.project.taskDateInvalid", { number });
      const lines = linesOf(task.subtasks);
      if (lines.length > MAX_SUBTASKS) {
        return t("ai.project.tooManySubtasks", { number, count: lines.length, max: MAX_SUBTASKS });
      }
      if (lines.some((line) => line.length > MAX_TITLE)) {
        return t("ai.project.subtaskTooLong", { number, max: MAX_TITLE });
      }
    }
    for (const [index, entry] of milestones.entries()) {
      if (kept(entry) && badDate(entry.due)) {
        return t("ai.project.milestoneDateInvalid", { number: index + 1 });
      }
    }
    return null;
  };
  const problem = problemOf();
  const setTask = (index: number, change: Partial<TaskDraft>) => {
    setTasks((current) =>
      current.map((task, place) => (place === index ? { ...task, ...change } : task)),
    );
  };
  const setMilestone = (index: number, change: Partial<MilestoneDraft>) => {
    setMilestones((current) =>
      current.map((entry, place) => (place === index ? { ...entry, ...change } : entry)),
    );
  };
  const options = [
    { value: "PRIVATE", label: t("projects.private"), hint: t("projects.privateHint") },
    { value: "TEAM", label: t("projects.team"), hint: t("projects.teamHint") },
  ] as const;

  return (
    <form
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (problem !== null || create.isPending) return;
        create.mutate(
          {
            name: name.trim(),
            visibility,
            customerId: customerOf || null,
            columns: columns.map((column) => column.trim()),
            tasks: [
              ...keptTasks.map((task) => ({
                title: task.title.trim(),
                description: task.description.trim(),
                column: task.column,
                due: task.due || null,
                // As they stand: more or longer ones than a task takes are refused above.
                subtasks: linesOf(task.subtasks),
                milestone: false,
              })),
              // A milestone lies in the first column: nothing is done at the start.
              ...keptMilestones.map((entry) => ({
                title: entry.title.trim(),
                description: "",
                column: 0,
                due: entry.due || null,
                subtasks: [],
                milestone: true,
              })),
            ],
          },
          {
            onSuccess: (project) => {
              void navigate(`/projects/${project.id}`);
            },
          },
        );
      }}
    >
      <div className="flex max-w-md flex-col gap-4">
        <FormField
          label={t("projects.name")}
          autoComplete="off"
          maxLength={120}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 field-label">{t("projects.visibility")}</legend>
          {options.map((option) => (
            <RadioCard
              key={option.value}
              name="draft-visibility"
              value={option.value}
              title={option.label}
              description={option.hint}
              checked={visibility === option.value}
              onChange={() => {
                setVisibility(option.value);
              }}
            />
          ))}
        </fieldset>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={customerId} className="field-label">
            {t("projects.customer")}
          </label>
          <Select
            id={customerId}
            value={customerOf}
            onValueChange={setCustomerOf}
            options={[
              { value: "", label: t("projects.noCustomer") },
              ...(customers.data ?? []).map((entry) => ({ value: entry.id, label: entry.name })),
            ]}
          />
        </div>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="field-label">{t("ai.project.columns")}</legend>
        <p className={`${SMALL} text-muted-foreground`}>{t("ai.project.columnsHint")}</p>
        <ol className="flex flex-wrap gap-2">
          {columns.map((column, index) => (
            <li key={index} className="min-w-40 flex-1">
              <Input
                aria-label={t("ai.project.column", { number: index + 1 })}
                maxLength={60}
                value={column}
                onChange={(event) => {
                  setColumns((current) =>
                    current.map((value, place) => (place === index ? event.target.value : value)),
                  );
                }}
              />
            </li>
          ))}
        </ol>
      </fieldset>

      {tasks.length > 0 ? (
        <fieldset className="flex flex-col">
          <legend className="field-label">{t("ai.project.tasks")}</legend>
          <p id={`${noteId}-lines`} className={`${SMALL} text-muted-foreground`}>
            {t("ai.project.subtasksHint")}
          </p>
          <ol className="flex flex-col">
            {tasks.map((task, index) => {
              const number = index + 1;
              return (
                <li key={index} className="flex items-start gap-1 border-b py-2 last:border-b-0">
                  <label className={CHECK}>
                    <Checkbox
                      aria-label={t("ai.project.keepTask", { number })}
                      checked={task.keep}
                      onChange={(event) => {
                        setTask(index, { keep: event.target.checked });
                      }}
                    />
                  </label>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <Input
                      aria-label={t("ai.project.taskTitle", { number })}
                      disabled={!task.keep}
                      maxLength={300}
                      value={task.title}
                      onChange={(event) => {
                        setTask(index, { title: event.target.value });
                      }}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Select
                        aria-label={t("ai.project.taskColumn", { number })}
                        className="w-auto max-w-full min-w-36"
                        disabled={!task.keep}
                        value={String(task.column)}
                        onValueChange={(value) => {
                          setTask(index, { column: Number(value) });
                        }}
                        options={columns.slice(0, -1).map((column, place) => ({
                          value: String(place),
                          label: column.trim() || t("ai.project.column", { number: place + 1 }),
                        }))}
                      />
                      <DateField
                        aria-label={t("ai.project.taskDue", { number })}
                        aria-invalid={task.keep && badDate(task.due) ? true : undefined}
                        className="w-auto min-w-44"
                        disabled={!task.keep}
                        value={task.due}
                        onChange={(due) => {
                          setTask(index, { due });
                        }}
                      />
                    </div>
                    <details className="group">
                      <summary
                        className={`flex min-h-11 cursor-pointer list-none items-center gap-1 ${SMALL} font-medium`}
                      >
                        {/* The sign that this opens: a flex row has no marker of its own. */}
                        <ChevronRightIcon
                          aria-hidden="true"
                          className="size-4 shrink-0 group-open:rotate-90"
                        />
                        {t("ai.project.more", { count: linesOf(task.subtasks).length })}
                      </summary>
                      <div className="flex flex-col gap-2 pb-1">
                        <textarea
                          aria-label={t("ai.project.taskDescription", { number })}
                          className={AREA}
                          rows={3}
                          disabled={!task.keep}
                          maxLength={Math.min(4000, DESCRIPTION_MAX)}
                          value={task.description}
                          onChange={(event) => {
                            setTask(index, { description: event.target.value });
                          }}
                        />
                        <textarea
                          aria-label={t("ai.project.taskSubtasks", { number })}
                          aria-describedby={`${noteId}-lines`}
                          className={AREA}
                          rows={Math.min(8, Math.max(2, task.subtasks.split("\n").length + 1))}
                          disabled={!task.keep}
                          value={task.subtasks}
                          onChange={(event) => {
                            setTask(index, { subtasks: event.target.value });
                          }}
                        />
                      </div>
                    </details>
                  </div>
                </li>
              );
            })}
          </ol>
        </fieldset>
      ) : null}

      {milestones.length > 0 ? (
        <fieldset className="flex flex-col">
          <legend className="field-label">{t("ai.project.milestones")}</legend>
          <p className={`${SMALL} text-muted-foreground`}>{t("ai.project.milestonesHint")}</p>
          <ol className="flex flex-col">
            {milestones.map((entry, index) => {
              const number = index + 1;
              return (
                <li key={index} className="flex items-start gap-1 border-b py-2 last:border-b-0">
                  <label className={CHECK}>
                    <Checkbox
                      aria-label={t("ai.project.keepMilestone", { number })}
                      checked={entry.keep}
                      onChange={(event) => {
                        setMilestone(index, { keep: event.target.checked });
                      }}
                    />
                  </label>
                  <div className="flex min-w-0 flex-1 flex-wrap gap-2">
                    <Input
                      aria-label={t("ai.project.milestoneTitle", { number })}
                      className="min-w-40 flex-1"
                      disabled={!entry.keep}
                      maxLength={300}
                      value={entry.title}
                      onChange={(event) => {
                        setMilestone(index, { title: event.target.value });
                      }}
                    />
                    <DateField
                      aria-label={t("ai.project.milestoneDue", { number })}
                      aria-invalid={entry.keep && badDate(entry.due) ? true : undefined}
                      className="w-auto min-w-44"
                      disabled={!entry.keep}
                      value={entry.due}
                      onChange={(due) => {
                        setMilestone(index, { due });
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ol>
        </fieldset>
      ) : null}

      {refine}
      <FormError message={create.error ? errorMessage(t, create.error) : null} />
      {/* What "Projekt anlegen" will do, before it is done. */}
      <p id={noteId} className={`${SMALL} text-muted-foreground`}>
        {problem ??
          t("ai.project.willCreate", {
            name: name.trim(),
            columns: columns.length,
            tasks: t("ai.project.taskCount", { count: keptTasks.length }),
            milestones: t("ai.project.milestoneCount", { count: keptMilestones.length }),
          })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          aria-describedby={noteId}
          aria-disabled={problem !== null || create.isPending || undefined}
        >
          {t("projects.create")}
        </Button>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t("ai.discard")}
        </Button>
      </div>
    </form>
  );
}
