import { hasProjectRole } from "@hakerl/shared";
import { type RefObject, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Input } from "@/components/ui/input";
import { useSearch } from "@/search/queries";

import { useBoard } from "./queries";

export interface TaskChoice {
  id: string;
  title: string;
  projectId: string;
}

/**
 * The search for another task inside a dialog: found by the search (G1), or without a text
 * one of the open tasks of the project. A click on a task chooses it. Used for dependencies
 * (A14) and for the tasks of a note (C19).
 */
export function TaskChoices({
  projectId,
  projectName,
  taken,
  pending,
  field,
  onPick,
}: {
  projectId: string;
  projectName: string;
  /** Tasks that cannot be chosen, by id. */
  taken: ReadonlySet<string>;
  pending: boolean;
  field: RefObject<HTMLInputElement | null>;
  onPick: (task: TaskChoice) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const listId = useId();
  const search = useSearch(query);
  const board = useBoard(projectId).data;
  const searching = query.trim().length >= 2;
  const choices: (TaskChoice & { place: string })[] = searching
    ? (search.data?.tasks ?? [])
        .map((hit) => hit.task)
        .filter((entry) => !taken.has(entry.id) && hasProjectRole(entry.role, "READ"))
        .map((entry) => ({
          id: entry.id,
          title: entry.title,
          projectId: entry.projectId,
          place: entry.projectName,
        }))
    : (board?.tasks ?? [])
        .filter((entry) => !taken.has(entry.id) && !entry.done)
        .map((entry) => ({
          id: entry.id,
          title: entry.title,
          projectId: entry.projectId,
          place: projectName,
        }));
  return (
    <>
      <Input
        ref={field}
        type="search"
        aria-label={t("tasks.relations.search")}
        aria-controls={listId}
        placeholder={t("tasks.relations.search")}
        maxLength={100}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
        }}
      />
      <ul id={listId} aria-label={t("tasks.relations.results")} className="flex flex-col gap-1">
        {choices.map((choice) => (
          <li key={choice.id}>
            <button
              type="button"
              disabled={pending}
              className="flex min-h-11 w-full flex-col items-start justify-center rounded-md px-3 py-1.5 text-left hover:bg-well focus-visible:outline-2 focus-visible:outline-primary disabled:text-muted-foreground"
              onClick={() => {
                onPick({ id: choice.id, title: choice.title, projectId: choice.projectId });
              }}
            >
              <span className="font-medium break-words">{choice.title}</span>
              <span className="text-sm text-muted-foreground">{choice.place}</span>
            </button>
          </li>
        ))}
      </ul>
      {choices.length === 0 && (!searching || search.isSuccess) ? (
        <p role="status" className="text-muted-foreground">
          {t("tasks.relations.noChoice")}
        </p>
      ) : null}
    </>
  );
}
