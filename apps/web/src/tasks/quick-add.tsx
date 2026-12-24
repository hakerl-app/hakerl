import { afterHoursDueDate, hasProjectRole } from "@hakerl/shared";
import { MoonIcon, SparklesIcon, XIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import { type SyntheticEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { useAiStatus } from "@/ai/queries";
import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { useProjects } from "@/projects/queries";
import { useTaskTemplates } from "@/templates/queries";

import { QuickAddPaste } from "./paste-lines";
import { insertAsLine, pastedBody } from "./paste-state";
import { type PasteAt, pasteLinesHandler } from "./pasted-lines";
import { useQuickAdd } from "./queries";
import { entryBody, useQuickParse } from "./quick-parse";
import { QuickParts } from "./quick-parts";

interface QuickAddDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sends the focus back to where the dialog was opened from. */
  onReturnFocus: () => void;
  /** The project or list that is open behind the dialog, if any: the suggested target. */
  openProjectId?: string | undefined;
  /** "Mehrere mit KI": hands over to "Aufgaben aus Text oder Bild" with the target (K12). */
  onCapture?: (projectId: string | null) => void;
}

/** Stands for the inbox in the choice of the target. */
const INBOX = "";

/**
 * Quick entry (B3, U3): a title is enough. The task goes where "Wohin" says: into the project
 * or list that is open, or else into the inbox. The dialog stays open and keeps the target,
 * so that several thoughts can be noted one after the other.
 */
export function QuickAddDialog({
  open,
  onOpenChange,
  onReturnFocus,
  openProjectId,
  onCapture,
}: QuickAddDialogProps) {
  const { t, i18n } = useTranslation();
  // Asked only while the dialog is open: it stands on every page.
  const ai = useAiStatus(undefined, open);
  // Offered while the AI is on for the installation; the dialog says why when a limit is up.
  const canCapture =
    onCapture !== undefined && ai.data !== undefined && ai.data.blockedBy !== "OFF";
  const user = useUser();
  const add = useQuickAdd();
  const projects = useProjects();
  const [title, setTitle] = useState("");
  // Parts of the line the user turned down (B4): they stay in the title.
  const [keep, setKeep] = useState<string[]>([]);
  const [saved, setSaved] = useState<{ title: string; target: string } | null>(null);
  // What the user chose in this opening; until then the suggestion counts.
  const [chosen, setChosen] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const targetId = useId();
  const templateId = useId();
  // A task template (E1), offered while the user sees one. With it the line is the title only.
  const templates = useTaskTemplates(open);
  const [template, setTemplate] = useState("");
  const chosenTemplate = templates.data?.some((entry) => entry.id === template) ? template : "";
  const dueHintId = useId();
  // After hours a new task is meant for the next workday (B13). "Entfernen" drops the
  // suggestion until the dialog closes.
  const [noSuggestion, setNoSuggestion] = useState(false);
  const suggestedDue =
    user.afterHoursGuard && !noSuggestion ? afterHoursDueDate(new Date(), user.timezone) : null;

  // Only where the user may add tasks; the list of projects never holds archived ones.
  const targets = (projects.data ?? []).filter((project) => hasProjectRole(project.role, "EDIT"));
  const nameOf = (id: string) => targets.find((project) => project.id === id)?.name;
  const suggested = openProjectId !== undefined && nameOf(openProjectId) ? openProjectId : INBOX;
  const wanted = chosen ?? suggested;
  // A project that is gone meanwhile falls back to the inbox.
  const chosenTarget = wanted === INBOX || nameOf(wanted) ? wanted : INBOX;
  // Quick entry (B4): day, time, "#Projekt", "@Person" and "!Priorität" in the line.
  const entry = useQuickParse(title, keep, {
    target: chosenTarget === INBOX ? null : chosenTarget,
    withProjects: true,
  });
  // A project named in the line wins over the choice below; not with a template.
  const target = chosenTemplate ? chosenTarget : (entry.projectId ?? chosenTarget);
  const targetName = target === INBOX ? null : (nameOf(target) ?? null);
  // Several lines pasted at once (B8): the question takes the place of the form, so that
  // "Rückgängig" is in reach once the dialog closes. Not with a template.
  const [pasted, setPasted] = useState<{ lines: string[]; at: PasteAt } | null>(null);
  // Back from the question the focus goes into the field, once the form is there again.
  const backToField = useRef(false);
  useEffect(() => {
    if (pasted || !backToField.current) return;
    backToField.current = false;
    field.current?.focus();
  }, [pasted]);

  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    if ((!title.trim() && !chosenTemplate) || add.isPending) return;
    if (chosenTemplate) {
      add.mutate(
        { title, projectId: target === INBOX ? null : target, templateId: chosenTemplate },
        {
          onSuccess: (task) => {
            setSaved({ title: task.title, target });
            setTitle("");
            setKeep([]);
          },
        },
      );
      return;
    }
    const { title: text, ...details } = entryBody(entry);
    add.mutate(
      {
        title: text,
        projectId: target === INBOX ? null : target,
        ...details,
        // A day in the line wins over the suggestion of the after-hours hint.
        due: details.due ?? (suggestedDue ? { date: suggestedDue, time: null } : null),
      },
      {
        onSuccess: (task) => {
          setSaved({ title: task.title, target });
          setTitle("");
          setKeep([]);
        },
      },
    );
  };
  const change = (next: boolean) => {
    if (!next) {
      // The next opening starts fresh, with the suggestion of the page it is opened on.
      setTitle("");
      setSaved(null);
      setChosen(null);
      setTemplate("");
      setKeep([]);
      setNoSuggestion(false);
      setPasted(null);
      add.reset();
    }
    onOpenChange(next);
  };
  const savedName = saved && saved.target !== INBOX ? nameOf(saved.target) : undefined;

  return (
    <Dialog.Root open={open} onOpenChange={change}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content
          // Typing can start at once: the focus goes to the field, not to the close button.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            field.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            onReturnFocus();
          }}
          // While pasted lines wait, Escape goes back to the form instead of closing. A click
          // beside the dialog does nothing then: closing would skip "Anhalten" and the way back
          // for the tasks made so far; "Abbrechen" of the question does both.
          onEscapeKeyDown={(event) => {
            if (pasted) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (pasted) event.preventDefault();
          }}
          className="fixed top-[12vh] left-1/2 z-50 flex w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-3 rounded-xl border bg-card p-5 text-foreground"
        >
          {pasted ? (
            <QuickAddPaste
              lines={pasted.lines}
              options={{ target: chosenTarget === INBOX ? null : chosenTarget, withProjects: true }}
              place={{ kind: "list" }}
              create={(task) => {
                const { due, ...body } = pastedBody(task);
                const place = task.entry.projectId ?? chosenTarget;
                return add.mutateAsync({
                  ...body,
                  projectId: place === INBOX ? null : place,
                  // A day in the line wins over the suggestion of the after-hours hint (B13).
                  due: due ?? (suggestedDue ? { date: suggestedDue, time: null } : null),
                });
              }}
              onCancel={() => {
                backToField.current = true;
                setPasted(null);
              }}
              onDone={() => {
                setPasted(null);
                change(false);
              }}
              onInsertAsLine={(text) => {
                setTitle(insertAsLine(pasted.at, text));
                backToField.current = true;
                setPasted(null);
              }}
            />
          ) : (
            <>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <Dialog.Title className="font-heading text-lg font-semibold">
                    {t("quickAdd.title")}
                  </Dialog.Title>
                  {/* Names the target, so it is clear where the task goes before it is sent. */}
                  <Dialog.Description className="break-words text-muted-foreground">
                    {targetName === null
                      ? t("quickAdd.hint")
                      : t("quickAdd.hintTarget", { name: targetName })}
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <Button type="button" variant="icon" aria-label={t("common.close")}>
                    <XIcon aria-hidden="true" />
                  </Button>
                </Dialog.Close>
              </div>
              <FormError message={add.error ? errorMessage(t, add.error) : null} />
              <form className="flex flex-col gap-3" onSubmit={onSubmit}>
                <Input
                  ref={field}
                  aria-label={t("quickAdd.label")}
                  placeholder={
                    chosenTemplate ? t("quickAdd.templatePlaceholder") : t("tasks.addPlaceholder")
                  }
                  maxLength={300}
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value);
                    if (event.target.value.trim() === "") setKeep([]);
                  }}
                  {...(chosenTemplate
                    ? {}
                    : {
                        onPaste: pasteLinesHandler((lines, at) => {
                          setPasted({ lines, at });
                        }),
                      })}
                />
                {chosenTemplate ? null : (
                  <QuickParts
                    entry={entry}
                    onDismiss={(part) => {
                      setKeep((current) => [...current, part.text]);
                      field.current?.focus();
                    }}
                  />
                )}
                <div className="flex flex-wrap items-end gap-2">
                  {templates.data && templates.data.length > 0 ? (
                    <div className="flex min-w-40 flex-1 flex-col gap-1">
                      <label htmlFor={templateId} className="field-label">
                        {t("quickAdd.template")}
                      </label>
                      <Select
                        id={templateId}
                        value={chosenTemplate}
                        onValueChange={setTemplate}
                        options={[
                          { value: "", label: t("quickAdd.noTemplate") },
                          ...templates.data.map((entry) => ({
                            value: entry.id,
                            label: entry.name,
                          })),
                        ]}
                      />
                    </div>
                  ) : null}
                  <div className="flex min-w-40 flex-1 flex-col gap-1">
                    <label htmlFor={targetId} className="field-label">
                      {t("quickAdd.target")}
                    </label>
                    <Select
                      id={targetId}
                      value={target}
                      onValueChange={setChosen}
                      options={[
                        { value: INBOX, label: t("nav.inbox") },
                        ...targets.map((project) => ({ value: project.id, label: project.name })),
                      ]}
                    />
                  </div>
                  <Button
                    type="submit"
                    disabled={add.isPending || (!title.trim() && !chosenTemplate)}
                  >
                    {t("quickAdd.submit")}
                  </Button>
                </div>
                {canCapture ? (
                  <div className="-mx-2 -my-1">
                    <Button
                      type="button"
                      variant="plain"
                      onClick={() => {
                        onCapture(target === INBOX ? null : target);
                      }}
                    >
                      <SparklesIcon aria-hidden="true" />
                      {t("capture.fromQuickAdd")}
                    </Button>
                  </div>
                ) : null}
                {suggestedDue && entry.due === null && !chosenTemplate ? (
                  <AfterHoursDue
                    date={suggestedDue}
                    language={i18n.language}
                    hintId={dueHintId}
                    onRemove={() => {
                      setNoSuggestion(true);
                      field.current?.focus();
                    }}
                  />
                ) : null}
              </form>
              <div className="flex min-h-11 flex-wrap items-center gap-x-3">
                <p role="status" className="min-w-0 break-words">
                  {saved
                    ? savedName
                      ? t("quickAdd.savedIn", { title: saved.title, name: savedName })
                      : t("quickAdd.saved", { title: saved.title })
                    : ""}
                </p>
                {saved ? (
                  <Link
                    to={saved.target === INBOX ? "/inbox" : `/projects/${saved.target}`}
                    className="flex min-h-11 items-center rounded-md font-medium text-secondary-foreground underline"
                    onClick={() => {
                      change(false);
                    }}
                  >
                    {savedName ? t("quickAdd.toTarget") : t("quickAdd.toInbox")}
                  </Link>
                ) : null}
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * The due date that the after-hours hint suggests (B13): a chip with the day, "Entfernen"
 * next to it, and below the sentence why. The task is saved with this date unless it is
 * removed.
 */
function AfterHoursDue({
  date,
  language,
  hintId,
  onRemove,
}: {
  date: string;
  language: string;
  hintId: string;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const day = new Date(`${date}T00:00:00.000Z`);
  const shown = new Intl.DateTimeFormat(language, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(day);
  const weekday = new Intl.DateTimeFormat(language, { weekday: "long", timeZone: "UTC" }).format(
    day,
  );
  return (
    <div role="group" aria-labelledby={`${hintId}-label`} className="flex flex-col gap-1">
      <span id={`${hintId}-label`} className="field-label">
        {t("quickAdd.due")}
      </span>
      <div className="flex items-center gap-2">
        <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-well pr-3 pl-2.5 text-xs font-medium text-foreground">
          <MoonIcon aria-hidden="true" className="size-3.5" />
          {shown}
        </span>
        <Button
          type="button"
          variant="plain"
          tone="danger"
          aria-label={t("quickAdd.dueRemove", { day: shown })}
          aria-describedby={hintId}
          onClick={onRemove}
        >
          {t("quickAdd.dueRemoveShort")}
        </Button>
      </div>
      <p id={hintId} className="text-sm text-muted-foreground">
        {t("quickAdd.afterHours", { day: weekday })}
      </p>
    </div>
  );
}
