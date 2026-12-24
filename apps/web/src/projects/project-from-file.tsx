import {
  type ImportNoteCode,
  type ImportPreview,
  type ImportSource,
  type ProjectInfo,
  type ProjectVisibility,
} from "@hakerl/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileUpIcon } from "lucide-react";
import { type SyntheticEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { ApiRequestError, uploadFile } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { RadioCard } from "@/components/ui/checkbox";

import { PROJECTS_KEY } from "./queries";

/** The source a file comes from, by its ending; null for anything else. */
function sourceOf(file: File): ImportSource | null {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) return "planner";
  if (name.endsWith(".json")) return "trello";
  return null;
}

const REASONS = [
  "FILE_UNREADABLE",
  "NOT_PLANNER",
  "NOT_TRELLO",
  "TOO_LARGE",
  "TOO_MANY_TASKS",
  "TOO_MANY_COLUMNS",
  "NO_TASKS",
  "WRONG_TYPE",
] as const;

/**
 * "Neues Projekt" → "Aus Datei" (F3): a Planner export (.xlsx) or a Trello board (.json). The
 * preview shows what would come, before anything is made; then name, visibility and "Projekt
 * anlegen". The file stays in the browser until then: it goes to the server for the preview
 * and once more for the import, and is never stored there.
 */
export function ProjectFromFile() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [wrongFile, setWrongFile] = useState(false);
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<ProjectVisibility>("PRIVATE");
  // The last preview stays in sight while a new one for another visibility is on its way.
  const [shown, setShown] = useState<ImportPreview | null>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const focusPreview = useRef(false);
  const previewId = useId();
  const preview = useMutation({
    mutationFn: (next: { file: File; visibility: ProjectVisibility }) =>
      uploadFile<ImportPreview>(
        `/import/preview?${new URLSearchParams({
          source: sourceOf(next.file) ?? "",
          file: next.file.name,
          visibility: next.visibility,
        }).toString()}`,
        next.file,
      ),
    onSuccess: (data) => {
      setShown(data);
      // The first look names the project; what the user typed stays.
      setName((current) => (current === "" ? data.name : current));
    },
  });
  const run = useMutation({
    mutationFn: (chosen: File) =>
      uploadFile<ProjectInfo>(
        `/import?${new URLSearchParams({
          source: sourceOf(chosen) ?? "",
          file: chosen.name,
          visibility,
          name: name.trim(),
        }).toString()}`,
        chosen,
      ),
    onSuccess: (project) => {
      void queryClient.invalidateQueries({ queryKey: PROJECTS_KEY });
      void navigate(`/projects/${project.id}`);
    },
  });
  // The focus goes to the preview of a new file once it is there.
  useEffect(() => {
    if (!shown || !focusPreview.current) return;
    focusPreview.current = false;
    previewHeading.current?.focus();
  }, [shown]);

  const choose = (chosen: File | undefined) => {
    run.reset();
    if (!chosen) return;
    setShown(null);
    if (sourceOf(chosen) === null) {
      setWrongFile(true);
      setFile(null);
      preview.reset();
      return;
    }
    setWrongFile(false);
    setFile(chosen);
    setName("");
    focusPreview.current = true;
    preview.mutate({ file: chosen, visibility });
  };
  const refusal = (error: unknown) => {
    if (error instanceof ApiRequestError && error.code === "IMPORT_REFUSED") {
      const reason = error.details["reason"];
      if (typeof reason === "string" && (REASONS as readonly string[]).includes(reason)) {
        return t(`projects.import.refused.${reason as (typeof REASONS)[number]}`, {
          max: Number(error.details["max"] ?? 0),
        });
      }
    }
    return errorMessage(t, error);
  };
  const data = shown;
  const noteText = (code: ImportNoteCode, count: number) =>
    t(`projects.import.note.${code}`, { count });

  return (
    <div className="flex max-w-140 flex-col gap-5">
      <p className="text-muted-foreground">{t("projects.import.intro")}</p>
      <div className="flex flex-col gap-1.5">
        <Button
          asChild
          variant="secondary"
          className="cursor-pointer self-start has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--accent)"
        >
          <label>
            <FileUpIcon aria-hidden="true" />
            {t(file ? "projects.import.other" : "projects.import.choose")}
            <input
              type="file"
              className="sr-only"
              accept=".xlsx,.json"
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                // Empty the field, so that the same file can be chosen again.
                event.target.value = "";
                choose(chosen);
              }}
            />
          </label>
        </Button>
        <p className="text-sm text-muted-foreground">
          {file
            ? t("projects.import.chosen", {
                name: file.name,
                source: t(`projects.import.source.${sourceOf(file) ?? "planner"}`),
              })
            : t("projects.import.hint")}
        </p>
      </div>
      <FormError
        message={
          wrongFile ? t("projects.import.wrongFile") : preview.error ? refusal(preview.error) : null
        }
      />
      {preview.isPending && !shown ? <p role="status">{t("projects.import.reading")}</p> : null}
      {data && file ? (
        <section
          aria-labelledby={previewId}
          className="flex flex-col gap-3 rounded-lg border bg-card p-3"
        >
          <h3 ref={previewHeading} id={previewId} tabIndex={-1} className="outline-none">
            {t("projects.import.previewTitle")}
          </h3>
          <p className="font-medium">
            {[
              t("projects.import.tasks", { count: data.counts.tasks }),
              data.counts.done > 0 ? t("projects.import.done", { count: data.counts.done }) : null,
              data.counts.subtasks > 0
                ? t("projects.import.subtasks", { count: data.counts.subtasks })
                : null,
              data.counts.comments > 0
                ? t("projects.import.comments", { count: data.counts.comments })
                : null,
              data.counts.links > 0
                ? t("projects.import.links", { count: data.counts.links })
                : null,
            ]
              .filter((part) => part !== null)
              .join(" · ")}
          </p>
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">{t("projects.import.columns")}</dt>
            <dd className="break-words">
              {[...data.columns, t("projects.import.doneColumn")].join(" · ")}
            </dd>
            {data.labels.reused.length + data.labels.created.length > 0 ? (
              <>
                <dt className="text-muted-foreground">{t("projects.import.labels")}</dt>
                <dd className="break-words">
                  {[
                    data.labels.reused.length > 0
                      ? t("projects.import.labelsReused", { names: data.labels.reused.join(", ") })
                      : null,
                    data.labels.created.length > 0
                      ? t("projects.import.labelsCreated", {
                          names: data.labels.created.join(", "),
                        })
                      : null,
                  ]
                    .filter((part) => part !== null)
                    .join(" · ")}
                </dd>
              </>
            ) : null}
            {data.people.assigned.length +
              data.people.noAccess.length +
              data.people.unknown.length >
            0 ? (
              <>
                <dt className="text-muted-foreground">{t("projects.import.people")}</dt>
                <dd className="break-words">
                  {[
                    data.people.assigned.length > 0
                      ? t("projects.import.peopleAssigned", {
                          names: data.people.assigned.join(", "),
                        })
                      : null,
                    data.people.noAccess.length > 0
                      ? t("projects.import.peopleNoAccess", {
                          names: data.people.noAccess.join(", "),
                        })
                      : null,
                    data.people.unknown.length > 0
                      ? t("projects.import.peopleUnknown", {
                          names: data.people.unknown.join(", "),
                        })
                      : null,
                  ]
                    .filter((part) => part !== null)
                    .join(" · ")}
                </dd>
              </>
            ) : null}
          </dl>
          {data.notes.length > 0 ? (
            <ul
              aria-label={t("projects.import.notes")}
              className="flex list-disc flex-col gap-1 pl-5 text-sm"
            >
              {data.notes.map((note) => (
                <li key={note.code}>{noteText(note.code, note.count)}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      {data && file ? (
        <form
          className="flex flex-col gap-5"
          noValidate
          onSubmit={(event: SyntheticEvent) => {
            event.preventDefault();
            if (name.trim() === "" || run.isPending) return;
            run.mutate(file);
          }}
        >
          <FormError message={run.error ? refusal(run.error) : null} />
          <FormField
            label={t("projects.name")}
            name="import-name"
            autoComplete="off"
            maxLength={120}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1.5 field-label">{t("projects.visibility")}</legend>
            {(["PRIVATE", "TEAM"] as const).map((value) => (
              <RadioCard
                key={value}
                name="import-visibility"
                value={value}
                title={t(value === "PRIVATE" ? "projects.private" : "projects.team")}
                description={t(value === "PRIVATE" ? "projects.privateHint" : "projects.teamHint")}
                checked={visibility === value}
                onChange={() => {
                  setVisibility(value);
                  // Who can be responsible depends on who sees the project: look again.
                  preview.mutate({ file, visibility: value });
                }}
              />
            ))}
          </fieldset>
          <Button
            type="submit"
            className="self-start"
            loading={run.isPending}
            disabled={name.trim() === ""}
          >
            {t("projects.create")}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
