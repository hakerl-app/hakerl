import type { ProjectTemplateInfo, ProjectVisibility } from "@hakerl/shared";
import { type SyntheticEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { DateFormField } from "@/components/date-form-field";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { RadioCard } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { useFieldErrors } from "@/lib/use-field-errors";
import { useToday } from "@/lib/use-today";
import { useApplyProjectTemplate } from "@/templates/queries";
import { useTemplateSummary } from "@/templates/summary";

/**
 * "Aus Vorlage" on "Neues Projekt" (E2): a template, the name of the new project, its start
 * date (day 0 of the template) and who sees it. Everything is made in one step.
 */
export function ProjectFromTemplate({ templates }: { templates: readonly ProjectTemplateInfo[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const apply = useApplyProjectTemplate();
  const today = useToday();
  const templateId = useId();
  const [chosen, setChosen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [start, setStart] = useState(today);
  const [visibility, setVisibility] = useState<ProjectVisibility>("PRIVATE");
  const summary = useTemplateSummary();
  const { form, errors, check, clear } = useFieldErrors<"name" | "start">();
  // A template that is gone meanwhile falls back to the first one.
  const template = templates.find((entry) => entry.id === chosen) ?? templates[0];
  const onSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (
      !check({
        name: !name.trim() && t("validation.name"),
        start: !start && t("templateKit.startMissing"),
      }) ||
      !template
    ) {
      return;
    }
    apply.mutate(
      { id: template.id, name: name.trim(), start, visibility },
      {
        onSuccess: (project) => {
          void navigate(`/projects/${project.id}`);
        },
      },
    );
  };
  const options = [
    { value: "PRIVATE", label: t("projects.private"), hint: t("projects.privateHint") },
    { value: "TEAM", label: t("projects.team"), hint: t("projects.teamHint") },
  ] as const;
  return (
    <form ref={form} className="flex max-w-140 flex-col gap-5" onSubmit={onSubmit} noValidate>
      <FormError message={apply.error ? errorMessage(t, apply.error) : null} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={templateId} className="field-label">
          {t("templateKit.template")}
        </label>
        <Select
          id={templateId}
          value={template?.id ?? ""}
          onValueChange={setChosen}
          options={templates.map((entry) => ({ value: entry.id, label: entry.name }))}
        />
        {template ? <p className="text-sm text-muted-foreground">{summary(template)}</p> : null}
      </div>
      <FormField
        label={t("projects.name")}
        name="project-name"
        autoComplete="off"
        required
        maxLength={120}
        error={errors.name}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          clear("name");
        }}
      />
      <DateFormField
        label={t("templateKit.start")}
        hint={t("templateKit.startHint")}
        error={errors.start}
        clearable={false}
        value={start}
        onChange={(date) => {
          setStart(date);
          clear("start");
        }}
      />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 field-label">{t("projects.visibility")}</legend>
        {options.map((option) => (
          <RadioCard
            key={option.value}
            name="template-project-visibility"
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
      <Button type="submit" className="self-start" loading={apply.isPending}>
        {t("templateKit.createProject")}
      </Button>
    </form>
  );
}
