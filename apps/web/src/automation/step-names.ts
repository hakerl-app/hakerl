import { useMemo } from "react";

import { useProjectPeople } from "@/projects/queries";
import { useBoard, useLabels } from "@/tasks/queries";

import type { StepNames } from "./step-text";

/**
 * What the steps of a project can name: the people with access to it, all labels and the
 * columns of its board. Also what the editor of steps offers to choose from.
 */
export function useStepChoices(projectId: string) {
  const people = useProjectPeople(projectId);
  const labels = useLabels();
  const board = useBoard(projectId);
  const names = useMemo<StepNames>(() => {
    const person = new Map((people.data ?? []).map((entry) => [entry.id, entry.name]));
    const label = new Map((labels.data ?? []).map((entry) => [entry.id, entry.name]));
    const column = new Map((board.data?.columns ?? []).map((entry) => [entry.id, entry.name]));
    return {
      person: (id) => person.get(id) ?? null,
      label: (id) => label.get(id) ?? null,
      column: (id) => column.get(id) ?? null,
    };
  }, [people.data, labels.data, board.data]);
  return {
    names,
    people: people.data ?? [],
    labels: labels.data ?? [],
    columns: board.data?.columns ?? [],
    ready: people.isSuccess && labels.isSuccess && board.isSuccess,
  };
}
