import type { ButtonRunResult, ButtonUndo, ProjectButtonInfo, TaskDetails } from "@hakerl/shared";
import { type QueryClient, useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { MousePointerClickIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { skipText } from "@/automation/step-text";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { useOfferUndo } from "@/layout/undo-context";
import { buttonsKey } from "@/projects/buttons-query";

import { afterTaskUpdate } from "./queries";

/** A button as the task shows it: with the project it comes from when that is a further one. */
interface ShownButton {
  button: ProjectButtonInfo;
  label: string;
}

/**
 * What a run or its way back means for the screen: the task, its comments and history, the
 * lists of its project and the board of the button's project, which may be a further one.
 */
async function settle(queryClient: QueryClient, task: TaskDetails, projectId: string) {
  await afterTaskUpdate(queryClient, task, {});
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["task", task.id] }),
    queryClient.invalidateQueries({ queryKey: ["board", projectId] }),
  ]);
}

/**
 * „Buttons“ in the task (E4, design guide "Buttons"): below the details, the buttons of the
 * project as second buttons, then those of the further projects with their project's name. A
 * click carries out the steps; the notice says so and offers „Rückgängig“ (V58). What was left
 * out stands right below the buttons as an error. Only who may edit the task sees the row.
 */
export function TaskButtons({ task }: { task: TaskDetails }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const offerUndo = useOfferUndo();
  const projects = [
    { id: task.projectId, name: null },
    ...(task.alsoIn ?? []).map((place) => ({ id: place.id, name: place.name })),
  ];
  const lists = useQueries({
    queries: projects.map((project) => ({
      queryKey: buttonsKey(project.id),
      queryFn: () => api<ProjectButtonInfo[]>(`/projects/${project.id}/buttons`),
    })),
  });
  const shown: ShownButton[] = projects.flatMap((project, index) =>
    (lists[index]?.data ?? []).map((button) => ({
      button,
      label:
        project.name === null
          ? button.name
          : t("buttons.ofProject", { name: button.name, project: project.name }),
    })),
  );
  // What came of the last click: left-out steps or a failure, said below the buttons.
  const [said, setSaid] = useState<{ error: string | null; status: string | null }>({
    error: null,
    status: null,
  });
  const run = useMutation({
    mutationFn: (button: ProjectButtonInfo) =>
      api<ButtonRunResult>(`/tasks/${task.id}/buttons/${button.id}/run`, { method: "POST" }),
    onMutate: () => {
      setSaid({ error: null, status: null });
    },
    onSuccess: (result, button) => {
      const skipped = result.results.flatMap((step) =>
        step.skipped === null
          ? []
          : [
              t("buttons.skippedStep", {
                step: t(`automation.kind.${step.kind}`),
                reason: skipText(t, step.skipped),
              }),
            ],
      );
      setSaid({
        error:
          skipped.length > 0
            ? [t("buttons.skipped", { name: button.name }), ...skipped].join("\n")
            : null,
        status: result.undo === null && skipped.length === 0 ? t("buttons.nothing") : null,
      });
      const undo = result.undo;
      if (undo !== null) {
        offerUndo({
          text: t("buttons.ran", { name: button.name }),
          undo: async () => {
            const back = await api<TaskDetails>(`/tasks/${task.id}/buttons/undo`, {
              method: "POST",
              body: undo satisfies ButtonUndo,
            });
            await settle(queryClient, back, button.projectId);
          },
        });
      }
      // The answer is in: the button is free again while the lists catch up.
      void settle(queryClient, result.task, button.projectId);
    },
    onError: (error) => {
      setSaid({ error: errorMessage(t, error), status: null });
    },
  });

  if (shown.length === 0) return null;
  return (
    <div data-task-buttons className="-mx-2 mt-2 flex flex-col gap-2 px-2">
      <div role="group" aria-label={t("buttons.title")} className="flex flex-wrap gap-x-3 gap-y-2">
        <span
          aria-hidden="true"
          className="flex min-h-11 w-32 shrink-0 items-center gap-2 text-sm text-muted-foreground"
        >
          <MousePointerClickIcon className="size-4 shrink-0" />
          {t("buttons.title")}
        </span>
        <ul className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {shown.map(({ button, label }) => (
            <li key={button.id}>
              <Button
                type="button"
                variant="secondary"
                loading={run.isPending && run.variables.id === button.id}
                // One after the other: a second button waits until the first is through.
                aria-disabled={run.isPending || undefined}
                onClick={() => {
                  if (!run.isPending) run.mutate(button);
                }}
              >
                {label}
              </Button>
            </li>
          ))}
        </ul>
      </div>
      <FormError message={said.error} />
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {said.status}
      </p>
    </div>
  );
}
