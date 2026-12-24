import {
  type AddPlacementRequest,
  hasProjectRole,
  PLACEMENTS_MAX,
  type PlacementInfo,
  type TaskDetails,
} from "@hakerl/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LayersIcon, XIcon } from "lucide-react";
import { type SyntheticEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { ColorDot } from "@/components/color-select";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useProjects } from "@/projects/queries";

import { DetailLine, DetailPopup } from "./detail-row";
import { useBoard } from "./queries";

/** After a task went into a project or out of one: the task, its boards and the views. */
function refresh(queryClient: ReturnType<typeof useQueryClient>, taskId: string) {
  return Promise.all(
    [["task", taskId], ["board"], ["views"]].map((queryKey) =>
      queryClient.invalidateQueries({ queryKey }),
    ),
  );
}

/** The further projects as links, each with its colour. */
function Places({ places }: { places: readonly PlacementInfo[] }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      {places.map((place) => (
        <span key={place.id} className="inline-flex items-center gap-1.5">
          {place.color ? <ColorDot color={place.color} /> : null}
          <span>{place.name}</span>
        </span>
      ))}
    </span>
  );
}

/**
 * The row "Auch in" of a task (A17, spec 4.19): the further projects it stands in.
 * Its popup leads to each of them, takes the task out of one, and puts it into one more.
 * Readers see the row once there is a further project.
 */
export function AlsoInDetail({ task, canEdit }: { task: TaskDetails; canEdit: boolean }) {
  const { t } = useTranslation();
  const places = task.alsoIn ?? [];
  const label = t("tasks.alsoIn.heading");
  if (!canEdit) {
    return (
      <DetailLine icon={LayersIcon} label={label}>
        <Places places={places} />
      </DetailLine>
    );
  }
  return (
    <DetailPopup
      icon={LayersIcon}
      label={label}
      addLabel={t("tasks.alsoIn.addShort")}
      set={places.length > 0}
      value={<Places places={places} />}
      // The first further project turns the button into a row higher up: the popup closes.
      closeWhen={String(places.length > 0)}
    >
      <AlsoInEditor task={task} />
    </DetailPopup>
  );
}

/** The further projects with "Entfernen", and the form to add one more. */
export function AlsoInEditor({ task }: { task: TaskDetails }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const places = task.alsoIn ?? [];
  const remove = useMutation({
    mutationFn: (place: PlacementInfo) =>
      api<undefined>(`/tasks/${task.id}/projects/${place.id}`, { method: "DELETE" }),
    onSettled: () => refresh(queryClient, task.id),
  });
  return (
    <div className="flex flex-col gap-3">
      <FormError message={remove.error ? errorMessage(t, remove.error) : null} />
      {places.length > 0 ? (
        <ul aria-label={t("tasks.alsoIn.heading")} className="flex flex-col">
          {places.map((place) => (
            <li key={place.id} className="flex items-center gap-2">
              <Link
                to={`/projects/${place.id}`}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md font-medium"
              >
                {place.color ? <ColorDot color={place.color} /> : null}
                <span className="min-w-0 name-wrap">{place.name}</span>
              </Link>
              <Button
                type="button"
                variant="icon"
                aria-label={t("tasks.alsoIn.remove", { project: place.name })}
                aria-disabled={remove.isPending || undefined}
                onClick={() => {
                  if (!remove.isPending) remove.mutate(place);
                }}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {places.length >= PLACEMENTS_MAX ? (
        <p className="text-sm text-muted-foreground">{t("tasks.alsoIn.full")}</p>
      ) : (
        <AddPlacement task={task} />
      )}
    </div>
  );
}

/** "In ein weiteres Projekt legen": a project the user may edit, then a column there. */
function AddPlacement({ task }: { task: TaskDetails }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const projectId = useId();
  const columnId = useId();
  const projects = useProjects();
  const taken = new Set([task.projectId, ...(task.alsoIn ?? []).map((place) => place.id)]);
  const offered = (projects.data ?? []).filter(
    (project) =>
      hasProjectRole(project.role, "EDIT") && project.kind !== "INBOX" && !taken.has(project.id),
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const target = chosen && offered.some((project) => project.id === chosen) ? chosen : null;
  const columns = (useBoard(target ?? "", target !== null).data?.columns ?? []).filter(
    // An open task goes into no done column.
    (column) => task.done || !column.done,
  );
  const [column, setColumn] = useState<string | null>(null);
  const into =
    columns.find((entry) => entry.id === column)?.id ??
    (task.done ? columns.find((entry) => entry.done) : undefined)?.id ??
    columns[0]?.id ??
    null;
  const add = useMutation({
    mutationFn: (body: AddPlacementRequest) =>
      api<TaskDetails>(`/tasks/${task.id}/projects`, { method: "POST", body }),
    onSuccess: () => {
      setChosen(null);
      setColumn(null);
    },
    onSettled: () => refresh(queryClient, task.id),
  });
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (!target || add.isPending) return;
    add.mutate({ projectId: target, ...(into ? { columnId: into } : {}) });
  };
  return (
    <form
      aria-label={t("tasks.alsoIn.add")}
      className="flex flex-col gap-2 border-t pt-3 first:border-t-0 first:pt-0"
      noValidate
      onSubmit={submit}
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={projectId} className="field-label">
          {t("tasks.alsoIn.project")}
        </label>
        <Select
          id={projectId}
          value={target}
          placeholder={
            offered.length === 0 ? t("tasks.alsoIn.noProject") : t("tasks.alsoIn.choose")
          }
          onValueChange={(next) => {
            setChosen(next);
            setColumn(null);
          }}
          options={offered.map((project) => ({ value: project.id, label: project.name }))}
        />
      </div>
      {target && columns.length > 1 ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={columnId} className="field-label">
            {t("tasks.move.columnShort")}
          </label>
          <Select
            id={columnId}
            value={into}
            onValueChange={setColumn}
            options={columns.map((entry) => ({ value: entry.id, label: entry.name }))}
          />
        </div>
      ) : null}
      <FormError message={add.error ? errorMessage(t, add.error) : null} />
      <div>
        <Button type="submit" variant="secondary" disabled={!target} loading={add.isPending}>
          {t("tasks.alsoIn.submit")}
        </Button>
      </div>
    </form>
  );
}
