import { PROGRESS_STEP, TASK_PRIORITIES, type TaskDetails, type TaskSummary } from "@hakerl/shared";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { Avatar } from "@/components/avatar";
import { FormError } from "@/components/form-error";
import { usePendingChoice } from "@/lib/use-pending-choice";
import { useActiveCustomers, useTaskPeople } from "@/projects/queries";

import { useUpdateTask } from "./queries";
import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";

interface FieldProps {
  task: TaskDetails;
  /** The look of the trigger: a row while the detail is set, a button with a plus else. */
  className: string;
  /** What the trigger shows; it gets the value in words that is shown right now. */
  face: (shown: string) => ReactNode;
}

/**
 * Priority of a task (A6): a select that shows the value and saves at once. It is never
 * switched off: a second choice made while the first is on its way has to count. A failure is
 * said right at the field.
 */
export function PriorityField({ task, className, face }: FieldProps) {
  const { t } = useTranslation();
  const update = useUpdateTask(task.id);
  const priority = usePendingChoice(task.priority);
  return (
    <>
      <Select
        variant="bare"
        className={className}
        aria-label={t("tasks.priority.label")}
        face={face(t(`tasks.priority.${priority.value}`))}
        value={priority.value}
        onValueChange={(next) => {
          update.mutate(
            { id: task.id, changes: { priority: next } },
            { onSettled: priority.choose(next) },
          );
        }}
        options={TASK_PRIORITIES.map((value) => ({
          value,
          label: t(`tasks.priority.${value}`),
        }))}
      />
      <FormError message={update.error ? errorMessage(t, update.error) : null} />
    </>
  );
}

/** The choices of the progress (A18): "auto" for the checklist, then 0 to 100 percent. */
const PROGRESS_CHOICES = [
  "auto",
  ...Array.from({ length: 100 / PROGRESS_STEP + 1 }, (_, index) => String(index * PROGRESS_STEP)),
];

/**
 * Progress of a task in percent (A18): a select like the priority. "Aus Unteraufgaben" lets the
 * checklist decide and names the percent it gives now; the others set it by hand.
 */
export function ProgressField({ task, className, face }: FieldProps) {
  const { t } = useTranslation();
  const update = useUpdateTask(task.id);
  const choice = usePendingChoice(task.progressSet ? String(task.progress ?? 0) : "auto");
  // What the checklist gives, for the entry "Aus Unteraufgaben".
  const fromChecklist =
    task.subtaskCount === 0 ? 0 : Math.round((task.subtaskDoneCount / task.subtaskCount) * 100);
  const words = (value: string) =>
    value === "auto"
      ? t("tasks.progress.auto", { value: fromChecklist })
      : t("tasks.progress.percent", { value: Number(value) });
  return (
    <>
      <Select
        variant="bare"
        className={className}
        aria-label={t("tasks.progress.label")}
        face={face(words(choice.value))}
        value={choice.value}
        onValueChange={(next) => {
          update.mutate(
            { id: task.id, changes: { progress: next === "auto" ? null : Number(next) } },
            { onSettled: choice.choose(next) },
          );
        }}
        options={PROGRESS_CHOICES.map((value) => ({ value, label: words(value) }))}
      />
      <FormError message={update.error ? errorMessage(t, update.error) : null} />
    </>
  );
}

/** Customer of a task (C16): the one of the project, or one of its own. Saves at once. */
export function CustomerField({ task, className, face }: FieldProps) {
  const { t } = useTranslation();
  const update = useUpdateTask(task.id);
  const customers = useActiveCustomers();
  const ownCustomer = task.customerInherited ? null : task.customer;
  const customer = usePendingChoice(ownCustomer?.id ?? "");
  const customerOptions = [
    ...(ownCustomer && !customers.data?.some((entry) => entry.id === ownCustomer.id)
      ? [ownCustomer]
      : []),
    ...(customers.data ?? []),
  ];
  const nameOf = (entry: (typeof customerOptions)[number]) =>
    entry.status === "ARCHIVED"
      ? `${entry.name} (${t("settings.customers.archived")})`
      : entry.name;
  // What the row says: the own customer that is shown right now, else the one of the project.
  const own = customerOptions.find((entry) => entry.id === customer.value);
  const shown = own ? nameOf(own) : (task.customer?.name ?? "");
  return (
    <>
      <Select
        variant="bare"
        className={className}
        aria-label={t("tasks.customer.label")}
        face={face(shown)}
        value={customer.value}
        onValueChange={(next) => {
          update.mutate(
            { id: task.id, changes: { customerId: next || null } },
            { onSettled: customer.choose(next) },
          );
        }}
        options={[
          {
            value: "",
            label:
              task.customerInherited && task.customer
                ? t("tasks.customer.inheritWith", { name: task.customer.name })
                : t("tasks.customer.inherit"),
          },
          ...customerOptions.map((entry) => ({ value: entry.id, label: nameOf(entry) })),
        ]}
      />
      <FormError message={update.error ? errorMessage(t, update.error) : null} />
    </>
  );
}

/** Who is responsible for a task, in words: the closed row and the view of readers. */
export function AssigneeSummary({ task }: { task: TaskDetails }) {
  const { t } = useTranslation();
  if (task.assignees.length === 0) {
    return <span className="text-muted-foreground">{t("tasks.assignees.none")}</span>;
  }
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {task.assignees.map((person) => (
        <span key={person.id} className="inline-flex items-center gap-1.5">
          <Avatar decorative name={person.name} initials={person.initials} />
          {person.name}
        </span>
      ))}
    </span>
  );
}

/** Responsible people of a task (A7): everybody with access can be ticked. Saves at once. */
export function AssigneeEditor({
  task,
  plain = false,
}: {
  task: TaskSummary;
  /** Without the hint below, where room is short ("Schnell ändern", V68). */
  plain?: boolean;
}) {
  const { t } = useTranslation();
  const update = useUpdateTask(task.id);
  const people = useTaskPeople(task);
  // Shown at once and never switched off: a second person ticked right away builds on the
  // first tick.
  const chosen = usePendingChoice<readonly string[]>(task.assignees.map((person) => person.id));
  const assigned = new Set(chosen.value);
  // People who lost access stay listed while they are assigned, so they can be removed.
  const candidates = [
    ...(people.data ?? []),
    ...task.assignees.filter((person) => !people.data?.some((other) => other.id === person.id)),
  ];
  return (
    <div className="flex flex-col gap-2">
      <FormError message={update.error ? errorMessage(t, update.error) : null} />
      <fieldset>
        <legend className="sr-only">{t("tasks.assignees.legend")}</legend>
        <div className="grid gap-x-4 @md:grid-cols-2">
          {candidates.map((person) => (
            <label key={person.id} className="flex min-h-11 cursor-pointer items-center gap-2.5">
              <Checkbox
                checked={assigned.has(person.id)}
                onChange={(event) => {
                  const next = new Set(assigned);
                  if (event.target.checked) next.add(person.id);
                  else next.delete(person.id);
                  update.mutate(
                    { id: task.id, changes: { assigneeIds: [...next] } },
                    { onSettled: chosen.choose([...next]) },
                  );
                }}
              />
              <span className="min-w-0 name-wrap">{person.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {plain ? null : <p className="text-sm text-muted-foreground">{t("tasks.assignees.hint")}</p>}
    </div>
  );
}
