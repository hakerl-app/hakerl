import { hasProjectRole, SEARCH_MIN_LENGTH, splitSnippet } from "@hakerl/shared";
import { ListTodoIcon, NotebookPenIcon, SearchIcon, SquareKanbanIcon } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { useOpenCommandPalette } from "@/layout/shell-context";
import { useUpdateTask } from "@/tasks/queries";
import { TaskRowBody } from "@/tasks/task-row";

import { useSearch } from "./queries";
import { GroupHead } from "@/components/group-head";
import { projectContext } from "@/tasks/row-context";

const projectOf = projectContext;

/**
 * Search (G1, spec 4.6): tasks by title, description, checklist items and comments,
 * notes by title and text (C19), projects and lists by name. Each hit says where the words were found and shows them marked.
 * The page has no field of its own (V24): the text is typed into the command search, whose
 * last entry "Alle Treffer anzeigen" leads here; the header shows the text.
 */
export function SearchPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const openPalette = useOpenCommandPalette();
  const query = (params.get("q") ?? "").trim();
  const search = useSearch(query);
  const update = useUpdateTask();
  const projectsId = useId();
  const tasksId = useId();
  const notesId = useId();
  const tooShort = query.length < SEARCH_MIN_LENGTH;
  const result = tooShort ? undefined : search.data;
  const found = result ? result.tasks.length + result.projects.length + result.notes.length : 0;
  const failure = search.error ?? update.error;

  const status = tooShort
    ? query === ""
      ? ""
      : t("search.tooShort")
    : !result
      ? search.isPending
        ? t("common.loading")
        : ""
      : found === 0
        ? t("search.nothing", { query: result.query })
        : t("search.summary", {
            parts: [
              t("search.tasksFound", { count: result.tasks.length }),
              t("search.projectsFound", { count: result.projects.length }),
              // Notes (C19) are named only when there are any.
              ...(result.notes.length > 0
                ? [t("search.notesFound", { count: result.notes.length })]
                : []),
            ].join(", "),
          });

  const nothing = !!result && !tooShort && found === 0;

  return (
    <div className="flex max-w-180 flex-col gap-6">
      <p className="text-sm text-muted-foreground">{t("search.hint")}</p>
      {query === "" ? (
        <EmptyState
          icon={SearchIcon}
          title={t("search.start.title")}
          text={t("search.start.text")}
          action={
            <Button
              type="button"
              onClick={() => {
                openPalette();
              }}
            >
              {t("search.start.action")}
            </Button>
          }
        />
      ) : null}
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {/* Without a hit the empty state below says it to the eye; this line says it aloud. */}
      <p role="status" className={nothing ? "sr-only" : "font-medium"}>
        {status}
      </p>
      {nothing ? (
        <EmptyState
          icon={SearchIcon}
          title={t("empty.search.title")}
          text={t("empty.search.text", { query: result.query })}
          action={
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                // Another word: the command search opens with this one, to change it.
                openPalette(query);
              }}
            >
              {t("empty.search.action")}
            </Button>
          }
        />
      ) : null}

      {result && result.projects.length > 0 ? (
        <section aria-labelledby={projectsId} className="flex flex-col gap-1">
          <GroupHead id={projectsId} count={result.projects.length}>
            {t("search.projectsHeading")}
          </GroupHead>
          <ul className="flex flex-col">
            {result.projects.map((project) => (
              <li key={project.id} className="border-b">
                <Link
                  to={`/projects/${project.id}`}
                  className="flex min-h-11 items-center gap-2.5 rounded-md font-medium"
                >
                  {project.kind === "LIST" ? (
                    <ListTodoIcon aria-hidden="true" className="size-4.5 shrink-0" />
                  ) : (
                    <SquareKanbanIcon aria-hidden="true" className="size-4.5 shrink-0" />
                  )}
                  <span className="min-w-0 flex-1 name-wrap">{project.name}</span>
                  <span className="shrink-0 text-sm font-normal text-muted-foreground">
                    {t(`projects.kind.${project.kind}`)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {result && result.tasks.length > 0 ? (
        <section aria-labelledby={tasksId} className="flex flex-col gap-1">
          <GroupHead id={tasksId} count={result.tasks.length}>
            {t("search.tasksHeading")}
          </GroupHead>
          {/* The list is a container: rows lay themselves out by its width. */}
          <ul className="@container flex flex-col">
            {result.tasks.map(({ task, snippet }) => (
              <li key={task.id} className="flex flex-wrap items-center gap-x-2 border-b">
                <TaskRowBody
                  task={task}
                  editable={hasProjectRole(task.role, "EDIT")}
                  context={projectOf}
                  update={update}
                />
                {snippet ? (
                  <p className="order-last basis-full pb-2 pl-13 text-sm break-words text-muted-foreground">
                    <span className="font-medium">{t(`search.fields.${snippet.field}`)}: </span>
                    <FoundText text={snippet.text} />
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
          {result.more ? <p className="text-muted-foreground">{t("search.more")}</p> : null}
        </section>
      ) : null}

      {result && result.notes.length > 0 ? (
        <section aria-labelledby={notesId} className="flex flex-col gap-1">
          <GroupHead id={notesId} count={result.notes.length}>
            {t("search.notesHeading")}
          </GroupHead>
          <ul className="flex flex-col">
            {result.notes.map((note) => (
              <li key={note.id} className="border-b">
                <Link
                  to={`/projects/${note.projectId}/notes/${note.id}`}
                  className="flex min-h-11 items-start gap-2.5 rounded-md py-2.5"
                >
                  <NotebookPenIcon aria-hidden="true" className="mt-0.5 size-4.5 shrink-0" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="font-medium break-words">{note.title}</span>
                    <span className="text-sm name-wrap text-muted-foreground">
                      {note.projectName}
                    </span>
                    {note.snippet ? (
                      <span className="text-sm break-words text-muted-foreground">
                        <FoundText text={note.snippet} />
                      </span>
                    ) : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** A stretch of a text with the found words marked: by weight and background, not colour alone. */
function FoundText({ text }: { text: string }) {
  return splitSnippet(text).map((part, index) =>
    part.found ? (
      <mark
        key={index}
        className="rounded-sm bg-secondary px-0.5 font-semibold text-secondary-foreground"
      >
        {part.text}
      </mark>
    ) : (
      <span key={index}>{part.text}</span>
    ),
  );
}
