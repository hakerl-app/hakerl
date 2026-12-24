import type { ProjectInfo } from "@hakerl/shared";
import { XIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import { type SyntheticEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";

import { useCopyProject } from "./queries";
import { Checkbox } from "@/components/ui/checkbox";

interface CopyProjectDialogProps {
  project: ProjectInfo;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sends the focus back to where the dialog was opened from. */
  onReturnFocus: () => void;
}

const checkRow = "flex min-h-11 cursor-pointer items-center gap-2.5";

/**
 * Copies a project or list (C5): a name, and two things to take along on request. The copy
 * belongs to who makes it; after it is made, the page of the copy opens.
 */
export function CopyProjectDialog({
  project,
  open,
  onOpenChange,
  onReturnFocus,
}: CopyProjectDialogProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const copy = useCopyProject(project.id);
  const suggested = t("projects.copy.defaultName", { name: project.name }).slice(0, 120);
  const [name, setName] = useState(suggested);
  const [dueDates, setDueDates] = useState(false);
  const [people, setPeople] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // After the copy is made the page changes: the focus must not jump back to the old page.
  const done = useRef(false);

  const change = (next: boolean) => {
    if (!next) {
      // The next opening starts fresh.
      setName(suggested);
      setDueDates(false);
      setPeople(false);
      copy.reset();
    }
    onOpenChange(next);
  };
  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (!name.trim() || copy.isPending) return;
    copy.mutate(
      { name, dueDates, people },
      {
        onSuccess: (created) => {
          done.current = true;
          change(false);
          void navigate(`/projects/${created.id}`);
        },
      },
    );
  };

  return (
    <Dialog.Root open={open} onOpenChange={change}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
        <Dialog.Content
          // The name is what most people change: the focus goes there, with the text selected.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            field.current?.focus();
            field.current?.select();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!done.current) onReturnFocus();
            done.current = false;
          }}
          className="fixed top-[8vh] left-1/2 z-50 flex max-h-[84vh] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-3 overflow-y-auto rounded-xl border bg-card p-5 text-foreground"
        >
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="font-heading text-lg font-semibold">
                {t("projects.copy.title")}
              </Dialog.Title>
              <Dialog.Description className="text-muted-foreground">
                {t("projects.copy.hint")}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button type="button" variant="icon" aria-label={t("common.close")}>
                <XIcon aria-hidden="true" />
              </Button>
            </Dialog.Close>
          </div>
          <FormError message={copy.error ? errorMessage(t, copy.error) : null} />
          <form className="flex flex-col gap-3" onSubmit={onSubmit} noValidate>
            <FormField
              ref={field}
              label={t("projects.copy.name")}
              name="copy-name"
              autoComplete="off"
              maxLength={120}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
            <label className={checkRow}>
              <Checkbox
                checked={dueDates}
                onChange={(event) => {
                  setDueDates(event.target.checked);
                }}
              />
              {t("projects.copy.dueDates")}
            </label>
            <div>
              <label className={checkRow}>
                <Checkbox
                  checked={people}
                  onChange={(event) => {
                    setPeople(event.target.checked);
                  }}
                />
                {t("projects.copy.people")}
              </label>
              <p className="pl-7.5 text-sm text-muted-foreground">
                {t("projects.copy.peopleHint")}
              </p>
            </div>
            {/* In a dialog: "Abbrechen" on the left, the main button on the right (V2). */}
            <div className="flex flex-wrap justify-end gap-2 max-md:flex-col-reverse">
              <Dialog.Close asChild>
                <Button type="button" variant="secondary">
                  {t("common.cancel")}
                </Button>
              </Dialog.Close>
              <Button type="submit" disabled={copy.isPending || !name.trim()}>
                {t("projects.copy.submit")}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
