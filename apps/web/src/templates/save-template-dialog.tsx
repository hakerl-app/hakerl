import type { TemplateVisibility } from "@hakerl/shared";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormField } from "@/components/form-field";
import { RadioCard } from "@/components/ui/checkbox";
import { FormDialog } from "@/components/ui/dialog";
import { useFieldErrors } from "@/lib/use-field-errors";

import { type TemplateKind, useTemplateMutations } from "./queries";

interface SaveTemplateDialogProps {
  kind: TemplateKind;
  /** The task or project the template is made from. */
  sourceId: string;
  /** The name the field starts with: the title of the task, the name of the project. */
  defaultName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: () => HTMLElement | null;
  /** Called once the template is saved, with its name. */
  onSaved?: (name: string) => void;
}

/**
 * "Als Vorlage speichern" (E1, E2): a name and who sees the template. The server takes what
 * the task or project holds now; days count from its earliest day.
 */
export function SaveTemplateDialog({
  kind,
  sourceId,
  defaultName,
  open,
  onOpenChange,
  returnFocus,
  onSaved,
}: SaveTemplateDialogProps) {
  const { t } = useTranslation();
  const { create } = useTemplateMutations(kind);
  // The field starts with the name of what is kept; the next opening starts fresh.
  const [name, setName] = useState<string | null>(null);
  const [visibility, setVisibility] = useState<TemplateVisibility>("PRIVATE");
  const { form, errors, check, clear } = useFieldErrors<"name">();
  const shown = name ?? defaultName.slice(0, 100);
  const change = (next: boolean) => {
    if (!next) {
      setName(null);
      setVisibility("PRIVATE");
      check({});
      create.reset();
    }
    onOpenChange(next);
  };
  const options = [
    { value: "PRIVATE", label: t("templateKit.private"), hint: t("templateKit.privateHint") },
    { value: "TEAM", label: t("templateKit.team"), hint: t("templateKit.teamHint") },
  ] as const;
  return (
    <FormDialog
      open={open}
      onOpenChange={change}
      formRef={form}
      title={t("templateKit.saveTitle")}
      description={t(kind === "task" ? "templateKit.saveTaskHint" : "templateKit.saveProjectHint")}
      submitLabel={t("templateKit.save")}
      pending={create.isPending}
      error={create.error ? errorMessage(t, create.error) : null}
      returnFocus={returnFocus}
      onSubmit={() => {
        const wanted = shown.trim();
        if (!check({ name: !wanted && t("validation.name") })) return;
        const done = {
          onSuccess: () => {
            onSaved?.(wanted);
            change(false);
          },
        };
        if (kind === "task") {
          create.mutate({ taskId: sourceId, name: wanted, visibility }, done);
        } else {
          create.mutate({ projectId: sourceId, name: wanted, visibility }, done);
        }
      }}
    >
      <FormField
        label={t("templateKit.name")}
        name="template-name"
        autoComplete="off"
        required
        maxLength={100}
        error={errors.name}
        value={shown}
        onChange={(event) => {
          setName(event.target.value);
          clear("name");
        }}
      />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 field-label">{t("templateKit.visibility")}</legend>
        {options.map((option) => (
          <RadioCard
            key={option.value}
            name="template-visibility"
            value={option.value}
            title={option.label}
            description={option.hint}
            checked={visibility === option.value}
            onChange={() => {
              setVisibility(option.value);
            }}
          />
        ))}
      </fieldset>
    </FormDialog>
  );
}
