import { fieldFilters, type Grouping, type ProjectView, type TaskFilter } from "@hakerl/shared";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormField } from "@/components/form-field";
import { Checkbox } from "@/components/ui/checkbox";
import { FormDialog } from "@/components/ui/dialog";
import { useSavedFilterMutations } from "@/filters/queries";
import { useFieldErrors } from "@/lib/use-field-errors";

interface SaveFilterDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The project whose filter is saved. */
  projectId: string;
  filter: TaskFilter;
  grouping: Grouping;
  /** The look the project is shown in; kept for a filter of this project only. */
  view: ProjectView;
  returnFocus: () => HTMLElement | null;
}

/**
 * "Filter speichern" (B7): the filter of a project under a name, for this project or for all
 * projects, and at once pinned to the sidebar unless the box is cleared (G6).
 */
export function SaveFilterDialog({
  open,
  onOpenChange,
  projectId,
  filter,
  grouping,
  view,
  returnFocus,
}: SaveFilterDialogProps) {
  const { t } = useTranslation();
  const { create } = useSavedFilterMutations();
  const [name, setName] = useState("");
  const [onlyHere, setOnlyHere] = useState(true);
  const [pinned, setPinned] = useState(true);
  // The main button is never switched off in advance: a click says at the field what is missing.
  const { form, errors, check, clear } = useFieldErrors<"name">();
  const change = (next: boolean) => {
    if (!next) {
      // The next opening starts fresh.
      setName("");
      setOnlyHere(true);
      setPinned(true);
      check({});
      create.reset();
    }
    onOpenChange(next);
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={change}
      formRef={form}
      title={t("savedFilters.saveTitle")}
      submitLabel={t("savedFilters.save")}
      pending={create.isPending}
      error={create.error ? errorMessage(t, create.error) : null}
      returnFocus={returnFocus}
      onSubmit={() => {
        const wanted = name.trim();
        if (!check({ name: !wanted && t("validation.name") })) return;
        create.mutate(
          {
            name: wanted,
            projectId: onlyHere ? projectId : null,
            // Own fields belong to this project (A15): a filter for all projects has none.
            filter: onlyHere ? filter : { ...filter, fields: undefined },
            grouping,
            view: onlyHere ? view : null,
            pinned,
          },
          {
            onSuccess: () => {
              change(false);
            },
          },
        );
      }}
    >
      <FormField
        label={t("savedFilters.name")}
        name="saved-filter-name"
        autoComplete="off"
        placeholder={t("savedFilters.namePlaceholder")}
        required
        maxLength={60}
        error={errors.name}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          clear("name");
        }}
      />
      <div className="flex flex-col">
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5">
          <Checkbox
            checked={onlyHere}
            onChange={(event) => {
              setOnlyHere(event.target.checked);
            }}
          />
          <span>{t("savedFilters.onlyHere")}</span>
        </label>
        <p className="pl-8 text-sm text-muted-foreground">
          {onlyHere ? t("savedFilters.onlyHereHint") : t("savedFilters.everywhereHint")}
          {!onlyHere && fieldFilters(filter).length > 0 ? ` ${t("savedFilters.fieldsStay")}` : ""}
        </p>
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5">
          <Checkbox
            checked={pinned}
            onChange={(event) => {
              setPinned(event.target.checked);
            }}
          />
          <span>{t("savedFilters.pinToo")}</span>
        </label>
      </div>
    </FormDialog>
  );
}
