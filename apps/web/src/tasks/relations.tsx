import {
  RELATION_KINDS,
  type RelationKind,
  type TaskDetails,
  type TaskRelationInfo,
} from "@hakerl/shared";
import { CheckIcon, PlusIcon, XIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";

import { useRelationMutations, useRelations } from "./queries";
import { TaskChoices } from "./task-choices";
import { TaskLink } from "./task-link";

/**
 * The dependencies of a task (A14, design guide "Abhängigkeiten"): one row per relation with
 * its kind in words, the other task as a link, its project and whether it is done. Who may
 * edit the task adds relations in a dialog and takes them away with the cross of a row.
 * Relations to tasks the user does not see are not there for them.
 */
export function Relations({ task, canEdit }: { task: TaskDetails; canEdit: boolean }) {
  const { t } = useTranslation();
  const relations = useRelations(task.id);
  const { remove } = useRelationMutations(task);
  const [picking, setPicking] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const list = relations.data ?? [];
  // The order of the kinds, then the order in which they were made.
  const rows = RELATION_KINDS.flatMap((kind) => list.filter((entry) => entry.kind === kind));
  return (
    <div className="flex flex-col gap-2">
      {relations.isPending ? (
        <p role="status">{t("common.loading")}</p>
      ) : rows.length === 0 ? (
        // Who may add one sees the button; that says enough.
        canEdit ? null : (
          <p className="text-muted-foreground">{t("tasks.relations.none")}</p>
        )
      ) : (
        <ul aria-label={t("tasks.relations.heading")} className="flex flex-col">
          {rows.map((relation) => (
            <RelationRow
              key={relation.id}
              relation={relation}
              canEdit={canEdit}
              pending={remove.isPending}
              onRemove={() => {
                remove.mutate(relation);
              }}
            />
          ))}
        </ul>
      )}
      <FormError message={remove.error ? errorMessage(t, remove.error) : null} />
      {canEdit ? (
        <Button
          ref={addButton}
          type="button"
          variant="plain"
          tone="quiet"
          className="self-start"
          aria-haspopup="dialog"
          onClick={() => {
            setPicking(true);
          }}
        >
          <PlusIcon aria-hidden="true" />
          {t("tasks.relations.add")}
        </Button>
      ) : null}
      {picking ? (
        <RelationPicker
          task={task}
          related={list}
          returnFocus={() => addButton.current}
          onClose={() => {
            setPicking(false);
          }}
        />
      ) : null}
    </div>
  );
}

function RelationRow({
  relation,
  canEdit,
  pending,
  onRemove,
}: {
  relation: TaskRelationInfo;
  canEdit: boolean;
  pending: boolean;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const other = relation.task;
  return (
    <li className="flex min-h-11 items-center gap-3 border-b last:border-b-0">
      <span className="w-28 shrink-0 text-sm text-muted-foreground">
        {t(`tasks.relations.kind.${relation.kind}`)}
      </span>
      {/* The link holds title and project: one target of at least 44 px. */}
      <TaskLink
        taskId={other.id}
        className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-sm py-1.5"
      >
        <span
          className={cn(
            "min-w-0 font-medium break-words hover:underline",
            other.done && "text-muted-foreground line-through",
          )}
        >
          {other.title}
          {other.done ? <span className="sr-only">{t("tasks.relations.done")}</span> : null}
        </span>
        <span className="min-w-0 name-wrap text-sm text-muted-foreground">{other.projectName}</span>
      </TaskLink>
      {other.done ? (
        <CheckIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      ) : null}
      {canEdit ? (
        <Button
          type="button"
          variant="icon"
          disabled={pending}
          aria-label={t("tasks.relations.remove", { title: other.title })}
          onClick={onRemove}
        >
          <XIcon aria-hidden="true" />
        </Button>
      ) : null}
    </li>
  );
}

/**
 * "Abhängigkeit hinzufügen": the kind first, then the other task, found by the search (G1) or
 * among the open tasks of the same board. A refusal (a circle, a pair that is related already)
 * stands in words in the dialog.
 */
function RelationPicker({
  task,
  related,
  onClose,
  returnFocus,
}: {
  task: TaskDetails;
  related: readonly TaskRelationInfo[];
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<RelationKind>("WAITS_FOR");
  const field = useRef<HTMLInputElement>(null);
  const kindId = useId();
  const { create } = useRelationMutations(task);
  // Not the task itself, and no task it is related to already: there is one relation a pair.
  const taken = new Set([task.id, ...related.map((entry) => entry.task.id)]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("tasks.relations.add")}
      description={t("tasks.relations.pickDescription", { title: task.title })}
      initialFocus={field}
      returnFocus={returnFocus}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={kindId} className="field-label">
          {t("tasks.relations.kindLabel")}
        </label>
        <Select
          id={kindId}
          value={kind}
          onValueChange={setKind}
          options={RELATION_KINDS.map((value) => ({
            value,
            label: t(`tasks.relations.kind.${value}`),
          }))}
        />
      </div>
      <FormError message={create.error ? errorMessage(t, create.error) : null} />
      <TaskChoices
        projectId={task.projectId}
        projectName={task.projectName}
        taken={taken}
        pending={create.isPending}
        field={field}
        onPick={(choice) => {
          create.mutate(
            { kind, taskId: choice.id, projectId: choice.projectId },
            { onSuccess: onClose },
          );
        }}
      />
    </Dialog>
  );
}
