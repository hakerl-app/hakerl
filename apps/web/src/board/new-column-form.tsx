import { type SyntheticEvent, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useQuickEntry } from "@/lib/use-quick-entry";

import { useColumnMutations } from "./queries";

/**
 * The form for a new column (C1). It stands above the board, also above the swimlanes: as a
 * column of its own at the end it lay outside the screen on most boards (U5). The button
 * "Neue Spalte" opens it, and so does the menu of the project. It stays open, so that several
 * columns can be named one after the other; Escape or "Schließen" ends it.
 */
export function NewColumnForm({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { add } = useColumnMutations(projectId);
  const entry = useQuickEntry((name) => add.mutateAsync(name));
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
  }, []);

  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    entry.submit();
  };

  return (
    <div className="flex flex-col gap-2">
      <form className="flex flex-wrap items-center gap-2" onSubmit={onSubmit}>
        <Input
          ref={field}
          data-new-column
          onKeyDown={(event) => {
            if (event.key === "Escape") onClose();
          }}
          aria-label={t("board.newColumn")}
          placeholder={t("board.newColumnPlaceholder")}
          className="max-w-xs min-w-40 flex-1"
          maxLength={60}
          value={entry.text}
          onChange={(event) => {
            entry.setText(event.target.value);
          }}
        />
        <Button type="submit" variant="secondary" disabled={!entry.text.trim()}>
          {t("board.createColumn")}
        </Button>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t("common.close")}
        </Button>
      </form>
      <FormError
        message={
          entry.failed
            ? t("errors.entryNotSaved", {
                text: entry.failed.text,
                reason: errorMessage(t, entry.failed.error),
              })
            : null
        }
      />
    </div>
  );
}
