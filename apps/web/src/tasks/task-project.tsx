import { hasProjectRole, type TaskDetails } from "@hakerl/shared";
import { FolderInputIcon } from "lucide-react";
import { type SyntheticEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { usePendingChoice } from "@/lib/use-pending-choice";
import { useInbox, useProjects } from "@/projects/queries";

import { ProjectLink } from "./project-link";
import { placeBefore, useBoard, useUpdateTask } from "./queries";
import { useOfferMoveUndo } from "./use-move-undo";

/** A refusal is said by the error of the mutation, at the place of the task. */
const noop = () => undefined;

/**
 * Where a task lives, in the popup of its place (V32): the way to its project, the column of
 * the board it stands in, and the way to move it (B3), from the inbox into a project or
 * between projects. Offered are the places the user may edit; into a project of another owner
 * only the owner of this project may move a task.
 *
 * The column changes at once, like every choice. Choosing a project and moving stay two
 * steps: a move drops the responsible people who cannot see the new project, so it is asked
 * for with its own button.
 */
export function TaskProject({
  task,
  onMoved,
}: {
  task: TaskDetails;
  /** Called once the task lives in another project: the popup closes then. */
  onMoved: () => void;
}) {
  const { t } = useTranslation();
  const update = useUpdateTask(task.id);
  const projects = useProjects();
  const inbox = useInbox();
  const selectId = useId();
  const columnId = useId();
  const hintId = useId();
  const [chosen, setChosen] = useState(task.projectId);
  const column = usePendingChoice(task.columnId);
  // The task itself does not carry the columns of its project; the board does.
  const board = useBoard(task.projectId).data;
  const columns = board?.columns ?? [];
  // Each move offers the way back (V52).
  const offerMoveUndo = useOfferMoveUndo();

  const editable = [
    ...(inbox.data ? [inbox.data] : []),
    ...(projects.data ?? []).filter((project) => hasProjectRole(project.role, "EDIT")),
  ];
  const owner = editable.find((place) => place.id === task.projectId)?.owner.id;
  const places =
    task.role === "OWNER" ? editable : editable.filter((place) => place.owner.id === owner);
  // The current place is always listed, also while the lists are still loading.
  const options = places.some((place) => place.id === task.projectId)
    ? places
    : [{ id: task.projectId, name: task.projectName }, ...places];

  const onMove = (event: SyntheticEvent) => {
    event.preventDefault();
    if (chosen === task.projectId || update.isPending) return;
    const place = placeBefore(task, board);
    update
      .mutateAsync(
        { id: task.id, changes: { projectId: chosen } },
        {
          onSuccess: (moved) => {
            // The next choice starts from the new place.
            setChosen(moved.projectId);
            onMoved();
          },
        },
      )
      // Offered also when this popup is gone with the answer: the task changed its place.
      .then((moved) => {
        offerMoveUndo(task.title, place, moved);
      }, noop);
  };

  return (
    <div className="flex flex-col gap-3">
      <FormError message={update.error ? errorMessage(t, update.error) : null} />
      <ProjectLink task={task} />
      {/* A board has several columns: the task changes its column right here (V27). */}
      {columns.length > 1 ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={columnId} className="field-label">
            {t("tasks.move.columnShort")}
          </label>
          <Select
            id={columnId}
            value={column.value}
            onValueChange={(next) => {
              const place = placeBefore(task, board);
              update
                .mutateAsync(
                  { id: task.id, changes: { columnId: next } },
                  { onSettled: column.choose(next) },
                )
                .then((moved) => {
                  offerMoveUndo(task.title, place, moved);
                }, noop);
            }}
            options={columns.map((entry) => ({ value: entry.id, label: entry.name }))}
          />
        </div>
      ) : null}
      <form className="flex flex-col gap-2" onSubmit={onMove}>
        <div className="flex flex-col gap-1">
          <label htmlFor={selectId} className="field-label">
            {t("tasks.move.label")}
          </label>
          <Select
            id={selectId}
            data-move-project
            aria-describedby={hintId}
            value={chosen}
            onValueChange={setChosen}
            options={options.map((place) => ({ value: place.id, label: place.name }))}
          />
        </div>
        <p id={hintId} className="text-sm text-muted-foreground">
          {t(task.role === "OWNER" ? "tasks.move.hint" : "tasks.move.hintEditor")}
        </p>
        <Button
          type="submit"
          variant="secondary"
          className="self-start"
          disabled={chosen === task.projectId || update.isPending}
        >
          <FolderInputIcon aria-hidden="true" />
          {t("tasks.move.submit")}
        </Button>
      </form>
    </div>
  );
}
