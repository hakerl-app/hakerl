import { PASTE_LINES_MAX } from "@hakerl/shared";
import { Dialog as Primitive } from "radix-ui";
import { type Ref, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { SwitchRow } from "@/components/ui/switch";
import { useProjects } from "@/projects/queries";

import { type PasteSetup, type PasteState, usePasteLines } from "./paste-state";
import { usePartWords } from "./quick-part-words";

/**
 * What the question shows below its title (design guide, "Rückfrage beim Einfügen"): the
 * lines with what was understood, "Als eine Zeile einfügen", the switch, the progress and the
 * buttons. The main button takes the focus when the question opens; Enter makes the tasks.
 */
export function PasteLinesBody({
  state,
  mainRef,
}: {
  state: PasteState;
  mainRef: Ref<HTMLButtonElement>;
}) {
  const { t } = useTranslation();
  const words = usePartWords();
  const projects = useProjects();
  const nameOf = (id: string) => projects.data?.find((project) => project.id === id)?.name ?? "";
  return (
    <div className="flex flex-col gap-4">
      <div
        role="region"
        aria-label={t("paste.lines")}
        // The list rolls on its own and holds nothing to focus: it takes the focus itself, so
        // that the keyboard can roll it (axe "scrollable-region-focusable").
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className="max-h-60 overflow-y-auto rounded-lg bg-well px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <ol className="flex flex-col divide-y divide-border">
          {state.rest.map((task, index) => {
            const elsewhere = task.entry.projectId;
            const meta = [
              ...task.entry.parts
                .filter((part) => part.kind !== "project")
                .map((part) => words(part)),
              ...(elsewhere !== null && elsewhere !== state.options.target
                ? [t("paste.in", { name: nameOf(elsewhere) })]
                : []),
              ...(task.description !== null ? [t("paste.cut")] : []),
            ];
            return (
              <li
                key={`${String(state.next + index)}:${task.line}`}
                className="flex flex-col gap-0.5 py-1.5"
              >
                <span className="break-words">{task.title}</span>
                {meta.length > 0 ? (
                  <span className="text-sm text-muted-foreground">{meta.join(" · ")}</span>
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>
      <div className="-mx-2 -my-1">
        <Button
          type="button"
          variant="plain"
          tone="quiet"
          disabled={state.running}
          onClick={state.insertAsLine}
        >
          {t("paste.asOneLine")}
        </Button>
      </div>
      <SwitchRow
        label={t("paste.recognize")}
        description={
          state.options.withProjects ? t("paste.recognizeHelpProjects") : t("paste.recognizeHelp")
        }
        checked={state.recognize}
        disabled={state.running || state.next > 0}
        onCheckedChange={state.setRecognize}
      />
      {state.tooMany ? (
        <FormError
          message={
            state.room < PASTE_LINES_MAX
              ? t("paste.tooManyForDay", { max: state.room, count: state.rest.length })
              : t("paste.tooMany", { max: state.room, count: state.rest.length })
          }
        />
      ) : null}
      <FormError message={state.error ? errorMessage(t, state.error) : null} />
      <p role="status" className={state.running ? "text-sm text-muted-foreground" : "sr-only"}>
        {state.running ? t("paste.progress", { done: state.next, total: state.lines }) : ""}
      </p>
      <DialogActions>
        <Button type="button" variant="secondary" onClick={state.cancel}>
          {state.running ? t("paste.stop") : t("common.cancel")}
        </Button>
        <Button
          ref={mainRef}
          type="button"
          loading={state.running}
          disabled={state.tooMany}
          onClick={() => {
            void state.run();
          }}
        >
          {state.next > 0
            ? t("paste.createRest", { count: state.rest.length })
            : t("paste.create", { count: state.rest.length })}
        </Button>
      </DialogActions>
    </div>
  );
}

/**
 * The question before pasted lines become tasks, as a dialog of its own (B8): for the lines of
 * lists, the inbox, "Mein Tag" and the columns of a board. It is shown only while lines wait.
 */
export function PasteLinesDialog({
  returnFocus,
  ...setup
}: PasteSetup & { returnFocus: () => HTMLElement | null }) {
  const state = usePasteLines(setup);
  const main = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) state.cancel();
      }}
      title={state.title}
      description={state.where}
      initialFocus={main}
      returnFocus={returnFocus}
    >
      <PasteLinesBody state={state} mainRef={main} />
    </Dialog>
  );
}

/**
 * The question inside "Neue Aufgabe": it takes the place of the form, with its own title, so
 * that the dialog closes as a whole afterwards and "Rückgängig" is in reach.
 */
export function QuickAddPaste(setup: PasteSetup) {
  const state = usePasteLines(setup);
  const main = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    main.current?.focus();
  }, []);
  // Escape goes back to the form instead of closing the dialog; the dialog lets it pass.
  const cancel = useRef(state.cancel);
  useEffect(() => {
    cancel.current = state.cancel;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      cancel.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Primitive.Title className="font-heading text-lg font-semibold">
          {state.title}
        </Primitive.Title>
        <Primitive.Description className="break-words text-muted-foreground">
          {state.where}
        </Primitive.Description>
      </div>
      <PasteLinesBody state={state} mainRef={main} />
    </div>
  );
}
