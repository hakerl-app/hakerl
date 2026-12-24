import {
  type AutomationAction,
  type CreateRuleRequest,
  type ProjectRuleInfo,
  RULE_ACTIONS_MAX,
  RULE_NAME_MAX,
  RULES_PER_PROJECT,
  type UpdateRuleRequest,
} from "@hakerl/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PencilIcon, PlusIcon, Trash2Icon, TriangleAlertIcon, WorkflowIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { describeRule, lastErrorText } from "@/automation/rule-text";
import { actionOf, draftOf, newStep, type StepDraft } from "@/automation/step-draft";
import { useStepChoices } from "@/automation/step-names";
import { StepsEditor } from "@/automation/steps-editor";
import {
  daysLimit,
  newTrigger,
  type TriggerDraft,
  triggerDraftOf,
  triggerOf,
} from "@/automation/trigger-draft";
import { TriggerEditor } from "@/automation/trigger-editor";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, FormDialog } from "@/components/ui/dialog";
import { RowMenu } from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import { useFieldErrors } from "@/lib/use-field-errors";
import { Group, GroupRow, Section } from "@/routes/settings/section";

import { rulesKey, useProjectRules } from "./rules-query";

/**
 * Einstellungen eines Projekts, „Regeln“ (E3, spec 4.20): up to twenty rules "Wenn …
 * dann …". Each row says the rule as one sentence, switches it on and off, and names what went
 * wrong the last time it ran. Who may edit the project adds, changes and deletes them; readers
 * see the list.
 */
export function ProjectRulesSection({
  projectId,
  canEdit,
}: {
  projectId: string;
  canEdit: boolean;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const rules = useProjectRules(projectId);
  const choices = useStepChoices(projectId);
  // The dialog: a new rule (null) or the one that is changed.
  const [editing, setEditing] = useState<ProjectRuleInfo | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<ProjectRuleInfo | null>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const settle = (list: ProjectRuleInfo[]) => {
    queryClient.setQueryData(rulesKey(projectId), list);
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: rulesKey(projectId) });
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api<ProjectRuleInfo[]>(`/rules/${id}`, {
        method: "PATCH",
        body: { enabled } satisfies UpdateRuleRequest,
      }),
    onSuccess: settle,
    onError: () => refresh(),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<undefined>(`/rules/${id}`, { method: "DELETE" }),
    onSettled: () => refresh(),
  });
  const list = rules.data ?? [];
  const full = list.length >= RULES_PER_PROJECT;
  const create = (
    <Button
      ref={createButton}
      type="button"
      variant="secondary"
      onClick={() => {
        setEditing(null);
      }}
    >
      <PlusIcon aria-hidden="true" />
      {t("rules.create")}
    </Button>
  );

  return (
    <Section title={t("rules.title")} hint={t("rules.hint")}>
      <FormError
        message={
          rules.error
            ? errorMessage(t, rules.error)
            : (toggle.error ?? remove.error)
              ? errorMessage(t, toggle.error ?? remove.error)
              : null
        }
      />
      {canEdit && list.length > 0 ? (
        full ? (
          <p className="text-sm text-muted-foreground">
            {t("rules.full", { max: RULES_PER_PROJECT })}
          </p>
        ) : (
          <div>{create}</div>
        )
      ) : null}
      {rules.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {rules.isSuccess && list.length === 0 ? (
        <EmptyState
          icon={WorkflowIcon}
          level={4}
          title={t("rules.emptyTitle")}
          text={t("rules.emptyText")}
          action={canEdit ? create : undefined}
        />
      ) : null}
      {list.length > 0 ? (
        <Group as="ul" label={t("rules.title")}>
          {list.map((rule) => (
            <RuleRow
              key={rule.id}
              rule={rule}
              sentence={describeRule(t, rule, choices.names, i18n.language)}
              canEdit={canEdit}
              busy={toggle.isPending && toggle.variables.id === rule.id}
              onToggle={(enabled) => {
                toggle.mutate({ id: rule.id, enabled });
              }}
              onEdit={() => {
                setEditing(rule);
              }}
              onDelete={() => {
                setDeleting(rule);
              }}
            />
          ))}
        </Group>
      ) : null}
      {canEdit ? (
        <>
          <RuleDialog
            key={editing === undefined ? "closed" : (editing?.id ?? "new")}
            projectId={projectId}
            rule={editing}
            choices={choices}
            onClose={() => {
              setEditing(undefined);
            }}
            onSaved={settle}
            returnFocus={() => createButton.current}
          />
          <ConfirmDialog
            open={deleting !== null}
            onOpenChange={(next) => {
              if (!next) setDeleting(null);
            }}
            title={t("rules.deleteTitle", { name: deleting?.name ?? "" })}
            text={t("rules.deleteText")}
            confirmLabel={t("common.delete")}
            pending={remove.isPending}
            returnFocus={() => createButton.current}
            onConfirm={() => {
              if (!deleting) return;
              remove.mutate(deleting.id, {
                onSuccess: () => {
                  setDeleting(null);
                },
              });
            }}
          />
        </>
      ) : null}
    </Section>
  );
}

/** One rule: name, sentence and the last fault; for editors the switch and the menu. */
function RuleRow({
  rule,
  sentence,
  canEdit,
  busy,
  onToggle,
  onEdit,
  onDelete,
}: {
  rule: ProjectRuleInfo;
  sentence: string;
  canEdit: boolean;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  return (
    <GroupRow as="li" className="min-h-13">
      <div className="flex min-w-0 flex-1 basis-48 items-start gap-2.5">
        <WorkflowIcon
          aria-hidden="true"
          className="mt-0.5 size-4.5 shrink-0 text-muted-foreground"
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium break-words">{rule.name}</span>
          <span className="text-sm break-words text-muted-foreground">{sentence}</span>
          {rule.lastError ? (
            <span
              data-rule-error
              className="mt-0.5 inline-flex items-start gap-1 text-sm break-words text-destructive"
            >
              <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              {lastErrorText(t, rule.lastError, rule.trigger)}
            </span>
          ) : null}
          {canEdit ? null : (
            <span className="text-sm text-muted-foreground">
              {t(rule.enabled ? "rules.isOn" : "rules.isOff")}
            </span>
          )}
        </div>
      </div>
      {canEdit ? (
        <div className="ml-auto flex items-center gap-2">
          <Switch
            checked={rule.enabled}
            busy={busy}
            aria-label={t("rules.switchOf", { name: rule.name })}
            onCheckedChange={onToggle}
          />
          <RowMenu
            label={t("settings.menuOf", { name: rule.name })}
            entries={[
              { label: t("rules.edit"), icon: PencilIcon, handsOn: true, onSelect: onEdit },
              {
                label: t("common.delete"),
                icon: Trash2Icon,
                danger: true,
                handsOn: true,
                onSelect: onDelete,
              },
            ]}
          />
        </div>
      ) : null}
    </GroupRow>
  );
}

/** „Regel anlegen“ and „Regel bearbeiten“: the name, „Wenn“ and up to three actions „Dann“. */
function RuleDialog({
  projectId,
  rule,
  choices,
  onClose,
  onSaved,
  returnFocus,
}: {
  projectId: string;
  /** Undefined: closed; null: a new rule. */
  rule: ProjectRuleInfo | null | undefined;
  choices: ReturnType<typeof useStepChoices>;
  onClose: () => void;
  onSaved: (list: ProjectRuleInfo[]) => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [name, setName] = useState(rule?.name ?? "");
  const [trigger, setTrigger] = useState<TriggerDraft>(
    rule ? triggerDraftOf(rule.trigger) : newTrigger(),
  );
  const [triggerError, setTriggerError] = useState<string | null>(null);
  const [steps, setSteps] = useState<StepDraft[]>(
    rule ? rule.actions.map(draftOf) : [newStep("SET_PRIORITY")],
  );
  const [stepErrors, setStepErrors] = useState<(string | undefined)[]>([]);
  const { form, errors, check } = useFieldErrors<"name">();
  // After a check that found a part without what it needs: that part gets the keyboard.
  const body = useRef<HTMLDivElement>(null);
  const focusProblem = useRef(false);
  useEffect(() => {
    if (!focusProblem.current) return;
    focusProblem.current = false;
    body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });
  const save = useMutation({
    mutationFn: (request: CreateRuleRequest) =>
      rule
        ? api<ProjectRuleInfo[]>(`/rules/${rule.id}`, {
            method: "PATCH",
            body: {
              name: request.name,
              trigger: request.trigger,
              actions: request.actions,
            } satisfies UpdateRuleRequest,
          })
        : api<ProjectRuleInfo[]>(`/projects/${projectId}/rules`, {
            method: "POST",
            body: request,
          }),
    onSuccess: (list) => {
      onSaved(list);
      onClose();
    },
  });
  const triggerErrorId = `${id}-trigger-error`;
  return (
    <FormDialog
      open={rule !== undefined}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      formRef={form}
      title={rule ? t("rules.editTitle", { name: rule.name }) : t("rules.create")}
      submitLabel={rule ? t("common.save") : t("rules.submit")}
      pending={save.isPending}
      error={save.error ? errorMessage(t, save.error) : null}
      returnFocus={returnFocus}
      onSubmit={() => {
        const wanted = name.trim();
        const when = triggerOf(trigger);
        const limit = daysLimit(trigger.kind);
        setTriggerError(
          when ? null : limit ? t("rules.daysInvalid", limit) : t("rules.triggerMissing"),
        );
        const results = steps.map(actionOf);
        setStepErrors(
          results.map((result) =>
            "problem" in result
              ? t(result.problem === "days" ? "automation.daysInvalid" : "automation.valueMissing")
              : undefined,
          ),
        );
        const nameOk = check({ name: !wanted && t("validation.name") });
        if (!nameOk) return;
        const actions = results.flatMap((result) => ("action" in result ? [result.action] : []));
        if (!when || actions.length !== steps.length) {
          focusProblem.current = true;
          return;
        }
        save.mutate({
          name: wanted,
          trigger: when,
          actions: actions satisfies AutomationAction[],
        });
      }}
    >
      <FormField
        label={t("rules.name")}
        hint={t("rules.nameHint")}
        autoComplete="off"
        maxLength={RULE_NAME_MAX}
        required
        value={name}
        error={errors.name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <div ref={body} className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 field-label">{t("rules.whenLegend")}</legend>
          <TriggerEditor
            draft={trigger}
            onChange={(next) => {
              setTrigger(next);
              setTriggerError(null);
            }}
            people={choices.people}
            labels={choices.labels}
            columns={choices.columns}
            errorId={triggerError ? triggerErrorId : undefined}
          />
          {triggerError ? (
            <p id={triggerErrorId} className="text-sm text-destructive">
              {triggerError}
            </p>
          ) : null}
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 field-label">{t("rules.then")}</legend>
          <StepsEditor
            steps={steps}
            onChange={(next) => {
              setSteps(next);
              setStepErrors([]);
            }}
            max={RULE_ACTIONS_MAX}
            people={choices.people}
            labels={choices.labels}
            columns={choices.columns}
            errors={stepErrors}
          />
        </fieldset>
      </div>
    </FormDialog>
  );
}
