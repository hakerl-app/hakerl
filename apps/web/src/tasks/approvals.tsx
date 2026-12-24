import {
  APPROVAL_TEXT_MAX,
  type ApprovalInfo,
  type ApprovalState,
  type TaskDetails,
} from "@hakerl/shared";
import { StampIcon, ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useFocusSwap } from "@/lib/use-focus-swap";
import { useTaskPeople } from "@/projects/queries";
import { Badge, Section } from "@/routes/settings/section";

import { useApprovalMutations, useApprovals } from "./approval-queries";

/** Name of a person of an approval; a deleted account (I6) has none. */
function usePersonName() {
  const { t } = useTranslation();
  return (person: ApprovalInfo["askedBy"]) => person?.name ?? t("common.deletedAccount");
}

function TextField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      <Textarea
        id={id}
        rows={2}
        maxLength={APPROVAL_TEXT_MAX}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {error ? (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The two answers of the person who was asked; a no needs its reason (D13). */
function Decision({
  approval,
  pending,
  onDecide,
}: {
  approval: ApprovalInfo;
  pending: boolean;
  onDecide: (decision: "GRANTED" | "REFUSED", remark: string) => void;
}) {
  const { t } = useTranslation();
  const [remark, setRemark] = useState("");
  const [missing, setMissing] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  const decide = (decision: "GRANTED" | "REFUSED") => {
    if (pending) return;
    if (decision === "REFUSED" && remark.trim() === "") {
      setMissing(true);
      form.current?.querySelector("textarea")?.focus();
      return;
    }
    onDecide(decision, remark.trim());
  };
  return (
    <div ref={form} className="flex flex-col gap-3">
      <TextField
        label={t("approvals.remark")}
        value={remark}
        error={missing ? t("approvals.remarkMissing") : null}
        onChange={(value) => {
          setRemark(value);
          setMissing(false);
        }}
      />
      <div className="flex flex-wrap gap-2" data-approval-actions={approval.id}>
        <Button
          type="button"
          aria-disabled={pending}
          onClick={() => {
            decide("GRANTED");
          }}
        >
          <ThumbsUpIcon aria-hidden="true" />
          {t("approvals.grant")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          aria-disabled={pending}
          onClick={() => {
            decide("REFUSED");
          }}
        >
          <ThumbsDownIcon aria-hidden="true" />
          {t("approvals.refuse")}
        </Button>
      </div>
    </div>
  );
}

/**
 * The open request of a task (D13), right below its details: who asked, what is to be decided,
 * and for the person who was asked the two answers. Nothing is shown without one.
 */
export function OpenApproval({ task }: { task: TaskDetails }) {
  const { t, i18n } = useTranslation();
  const name = usePersonName();
  const user = useUser();
  const approvals = useApprovals(task.id);
  const { decide, withdraw } = useApprovalMutations(task.id, task.projectId);
  const headingId = useId();
  const open = approvals.data?.find((approval) => approval.state === "PENDING");
  // Asking, deciding and taking back swap this block for the section below, or the other way
  // round, and the button that was pressed goes with it: the focus follows to what is there.
  const known = approvals.isSuccess;
  const shown = useRef<string | null | undefined>(undefined);
  const block = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!known) return;
    const before = shown.current;
    shown.current = open?.id ?? null;
    if (before === undefined || before === shown.current) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    (block.current ?? document.querySelector<HTMLElement>("[data-approvals]"))?.focus();
  }, [known, open?.id]);
  const failure = decide.error ?? withdraw.error;
  const error = failure ? (
    <div className="mt-4">
      <FormError message={errorMessage(t, failure)} />
    </div>
  ) : null;
  if (!open) return error;
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(
    new Date(open.askedAt),
  );
  const mine = open.canDecide && open.decider?.id === user.id;
  return (
    <>
      {error}
      <section
        ref={block}
        tabIndex={-1}
        aria-labelledby={headingId}
        className="mt-4 flex flex-col gap-3 rounded-lg border bg-card p-4 outline-none"
      >
        <div className="flex flex-col gap-1">
          <h3 id={headingId} className="flex items-center gap-2">
            <StampIcon aria-hidden="true" className="size-4.5 shrink-0" />
            {mine ? t("approvals.yourWord") : t("approvals.waitsFor", { name: name(open.decider) })}
          </h3>
          <p className="text-sm text-muted-foreground">
            {t("approvals.askedBy", { name: name(open.askedBy), date })}
          </p>
        </div>
        {open.question ? <p className="break-words whitespace-pre-wrap">{open.question}</p> : null}
        {mine ? (
          <Decision
            approval={open}
            pending={decide.isPending}
            onDecide={(decision, remark) => {
              decide.mutate({ id: open.id, decision, remark });
            }}
          />
        ) : null}
        {open.canWithdraw ? (
          <div>
            <Button
              type="button"
              variant="plain"
              tone="quiet"
              aria-disabled={withdraw.isPending}
              onClick={() => {
                if (!withdraw.isPending) withdraw.mutate(open.id);
              }}
            >
              {t("approvals.withdraw")}
            </Button>
          </div>
        ) : null}
      </section>
    </>
  );
}

/** Asks one person for their word. */
function AskForm({
  task,
  onClose,
  mutation,
}: {
  task: TaskDetails;
  onClose: () => void;
  mutation: ReturnType<typeof useApprovalMutations>["ask"];
}) {
  const { t } = useTranslation();
  const user = useUser();
  const people = useTaskPeople(task);
  const others = (people.data ?? []).filter((person) => person.id !== user.id);
  const [deciderId, setDeciderId] = useState("");
  const [question, setQuestion] = useState("");
  const [missing, setMissing] = useState(false);
  const person = useId();
  return (
    <form
      noValidate
      className="flex flex-col gap-4 rounded-lg border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (mutation.isPending) return;
        if (!deciderId) {
          setMissing(true);
          document.getElementById(person)?.focus();
          return;
        }
        mutation.mutate({ deciderId, question: question.trim() }, { onSuccess: onClose });
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={person} className="field-label">
          {t("approvals.who")}
        </label>
        <Select
          id={person}
          value={deciderId}
          onValueChange={(value) => {
            setDeciderId(value);
            setMissing(false);
          }}
          placeholder={t("approvals.choose")}
          options={others.map((entry) => ({ value: entry.id, label: entry.name }))}
        />
        {missing ? <FormError message={t("approvals.whoMissing")} /> : null}
        {people.isSuccess && others.length === 0 ? (
          <p className="text-muted-foreground">{t("approvals.nobody")}</p>
        ) : null}
      </div>
      <TextField label={t("approvals.question")} value={question} onChange={setQuestion} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" aria-disabled={mutation.isPending}>
          {t("approvals.send")}
        </Button>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

type ClosedApproval = ApprovalInfo & { readonly state: Exclude<ApprovalState, "PENDING"> };
const isClosed = (approval: ApprovalInfo): approval is ClosedApproval =>
  approval.state !== "PENDING";

const TONES = { GRANTED: "accent", REFUSED: "danger", WITHDRAWN: "neutral" } as const;

/**
 * The section "Freigabe" of the task view (D13): what was decided before, newest first, and
 * the way to ask. For readers it appears only once there is something to read.
 */
export function Approvals({ task, canEdit }: { task: TaskDetails; canEdit: boolean }) {
  const { t, i18n } = useTranslation();
  const name = usePersonName();
  const approvals = useApprovals(task.id);
  const { ask } = useApprovalMutations(task.id, task.projectId);
  const [asking, setAsking] = useState(false);
  const askButton = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLDivElement>(null);
  useFocusSwap(asking, form, askButton);
  if (!approvals.data) return null;
  const closed = approvals.data.filter(isClosed);
  const waits = closed.length < approvals.data.length;
  const canAsk = canEdit && !waits;
  if (closed.length === 0 && !canAsk) return null;
  const when = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });

  let end: ReactNode = null;
  if (canAsk && asking) {
    end = (
      <div ref={form} tabIndex={-1} className="outline-none">
        <AskForm
          task={task}
          mutation={ask}
          onClose={() => {
            ask.reset();
            setAsking(false);
          }}
        />
      </div>
    );
  } else if (canAsk) {
    end = (
      <div>
        <Button
          ref={askButton}
          type="button"
          variant="secondary"
          onClick={() => {
            setAsking(true);
          }}
        >
          <StampIcon aria-hidden="true" />
          {t("approvals.ask")}
        </Button>
      </div>
    );
  }
  return (
    <div data-approvals tabIndex={-1} className="outline-none">
      <Section title={t("approvals.heading")}>
        <FormError message={ask.error ? errorMessage(t, ask.error) : null} />
        {closed.length === 0 ? null : (
          <ul className="flex flex-col divide-y rounded-lg border bg-card">
            {closed.map((approval) => (
              <li key={approval.id} className="flex flex-col gap-1.5 px-4 py-3">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Badge tone={TONES[approval.state]}>
                    {t(`approvals.state.${approval.state}`)}
                  </Badge>
                  <span className="min-w-0 text-sm text-muted-foreground">
                    {t(
                      approval.state === "WITHDRAWN" ? "approvals.lineWithdrawn" : "approvals.line",
                      {
                        decider: name(approval.decider),
                        asker: name(approval.askedBy),
                        date: when.format(new Date(approval.closedAt ?? approval.askedAt)),
                      },
                    )}
                  </span>
                </p>
                {approval.question ? (
                  <p className="break-words whitespace-pre-wrap">{approval.question}</p>
                ) : null}
                {approval.remark ? (
                  <p className="break-words whitespace-pre-wrap text-muted-foreground">
                    {t("approvals.remarkOf", { remark: approval.remark })}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {end}
      </Section>
    </div>
  );
}
