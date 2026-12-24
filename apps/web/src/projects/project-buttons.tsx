import {
  AUTOMATION_ACTIONS_MAX,
  type AutomationAction,
  BUTTON_NAME_MAX,
  BUTTONS_PER_PROJECT,
  type CreateButtonRequest,
  type ProjectButtonInfo,
  type UpdateButtonRequest,
} from "@hakerl/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  MousePointerClickIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { useStepChoices } from "@/automation/step-names";
import { describeSteps } from "@/automation/step-text";
import { actionOf, draftOf, newStep, type StepDraft } from "@/automation/step-draft";
import { StepsEditor } from "@/automation/steps-editor";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, FormDialog } from "@/components/ui/dialog";
import { RowMenu } from "@/components/ui/menu";
import { useFieldErrors } from "@/lib/use-field-errors";
import { Group, GroupRow, Section } from "@/routes/settings/section";

import { buttonsKey, useProjectButtons } from "./buttons-query";

/**
 * Einstellungen eines Projekts, „Buttons“ (E4, spec 4.20): up to ten buttons, each a
 * name and up to five steps that run on a task of the project with one click. Who may edit the
 * project adds, changes, orders and deletes them; readers see the list.
 */
export function ProjectButtonsSection({
  projectId,
  canEdit,
}: {
  projectId: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const buttons = useProjectButtons(projectId);
  const choices = useStepChoices(projectId);
  // The dialog: a new button (null) or the one that is changed.
  const [editing, setEditing] = useState<ProjectButtonInfo | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<ProjectButtonInfo | null>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const settle = (list: ProjectButtonInfo[]) => {
    queryClient.setQueryData(buttonsKey(projectId), list);
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: buttonsKey(projectId) });
  const order = useMutation({
    mutationFn: (ids: string[]) =>
      api<ProjectButtonInfo[]>(`/projects/${projectId}/buttons/order`, {
        method: "PUT",
        body: { ids },
      }),
    onSuccess: settle,
    onError: () => refresh(),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<undefined>(`/buttons/${id}`, { method: "DELETE" }),
    onSettled: () => refresh(),
  });
  const list = buttons.data ?? [];
  const full = list.length >= BUTTONS_PER_PROJECT;
  const move = (from: number, to: number) => {
    const ids = list.map((button) => button.id);
    const [moved] = ids.splice(from, 1);
    if (moved === undefined) return;
    ids.splice(to, 0, moved);
    order.mutate(ids);
  };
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
      {t("buttons.create")}
    </Button>
  );

  return (
    <Section title={t("buttons.title")} hint={t("buttons.hint")}>
      <FormError
        message={
          buttons.error
            ? errorMessage(t, buttons.error)
            : (order.error ?? remove.error)
              ? errorMessage(t, order.error ?? remove.error)
              : null
        }
      />
      {canEdit && list.length > 0 ? (
        full ? (
          <p className="text-sm text-muted-foreground">
            {t("buttons.full", { max: BUTTONS_PER_PROJECT })}
          </p>
        ) : (
          <div>{create}</div>
        )
      ) : null}
      {buttons.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {buttons.isSuccess && list.length === 0 ? (
        <EmptyState
          icon={MousePointerClickIcon}
          level={4}
          title={t("buttons.emptyTitle")}
          text={t("buttons.emptyText")}
          action={canEdit ? create : undefined}
        />
      ) : null}
      {list.length > 0 ? (
        <Group as="ul" label={t("buttons.title")}>
          {list.map((button, place) => (
            <GroupRow as="li" key={button.id} className="min-h-13">
              <div className="flex min-w-0 flex-1 basis-40 items-center gap-2.5">
                <MousePointerClickIcon
                  aria-hidden="true"
                  className="size-4.5 shrink-0 text-muted-foreground"
                />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium break-words">{button.name}</span>
                  <span className="text-sm break-words text-muted-foreground">
                    {describeSteps(t, button.steps, choices.names)}
                  </span>
                </div>
              </div>
              {canEdit ? (
                <div className="ml-auto flex items-center gap-1">
                  <RowMenu
                    label={t("settings.menuOf", { name: button.name })}
                    entries={[
                      {
                        label: t("buttons.edit"),
                        icon: PencilIcon,
                        handsOn: true,
                        onSelect: () => {
                          setEditing(button);
                        },
                      },
                      {
                        label: t("fields.up"),
                        icon: ArrowUpIcon,
                        disabled: order.isPending || place === 0,
                        onSelect: () => {
                          move(place, place - 1);
                        },
                      },
                      {
                        label: t("fields.down"),
                        icon: ArrowDownIcon,
                        disabled: order.isPending || place === list.length - 1,
                        onSelect: () => {
                          move(place, place + 1);
                        },
                      },
                      {
                        label: t("common.delete"),
                        icon: Trash2Icon,
                        danger: true,
                        handsOn: true,
                        onSelect: () => {
                          setDeleting(button);
                        },
                      },
                    ]}
                  />
                </div>
              ) : null}
            </GroupRow>
          ))}
        </Group>
      ) : null}
      {canEdit ? (
        <>
          <ButtonDialog
            key={editing === undefined ? "closed" : (editing?.id ?? "new")}
            projectId={projectId}
            button={editing}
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
            title={t("buttons.deleteTitle", { name: deleting?.name ?? "" })}
            text={t("buttons.deleteText")}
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

/** „Button anlegen“ and „Button bearbeiten“: the name and up to five steps. */
function ButtonDialog({
  projectId,
  button,
  choices,
  onClose,
  onSaved,
  returnFocus,
}: {
  projectId: string;
  /** Undefined: closed; null: a new button. */
  button: ProjectButtonInfo | null | undefined;
  choices: ReturnType<typeof useStepChoices>;
  onClose: () => void;
  onSaved: (list: ProjectButtonInfo[]) => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(button?.name ?? "");
  const [steps, setSteps] = useState<StepDraft[]>(button ? button.steps.map(draftOf) : [newStep()]);
  const [stepErrors, setStepErrors] = useState<(string | undefined)[]>([]);
  const { form, errors, check } = useFieldErrors<"name">();
  // After a check that found a step without what it needs: that step gets the keyboard.
  const stepsBox = useRef<HTMLFieldSetElement>(null);
  const focusStep = useRef(false);
  useEffect(() => {
    if (!focusStep.current) return;
    focusStep.current = false;
    stepsBox.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });
  const save = useMutation({
    mutationFn: (body: CreateButtonRequest) =>
      button
        ? api<ProjectButtonInfo[]>(`/buttons/${button.id}`, {
            method: "PATCH",
            body: body satisfies UpdateButtonRequest,
          })
        : api<ProjectButtonInfo[]>(`/projects/${projectId}/buttons`, { method: "POST", body }),
    onSuccess: (list) => {
      onSaved(list);
      onClose();
    },
  });
  return (
    <FormDialog
      open={button !== undefined}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      formRef={form}
      title={button ? t("buttons.editTitle", { name: button.name }) : t("buttons.create")}
      submitLabel={button ? t("common.save") : t("buttons.submit")}
      pending={save.isPending}
      error={save.error ? errorMessage(t, save.error) : null}
      returnFocus={returnFocus}
      onSubmit={() => {
        const wanted = name.trim();
        const results = steps.map(actionOf);
        const problems = results.map((result) =>
          "problem" in result
            ? t(result.problem === "days" ? "automation.daysInvalid" : "automation.valueMissing")
            : undefined,
        );
        setStepErrors(problems);
        const nameOk = check({ name: !wanted && t("validation.name") });
        if (!nameOk) return;
        const actions = results.flatMap((result) => ("action" in result ? [result.action] : []));
        if (actions.length !== steps.length) {
          focusStep.current = true;
          return;
        }
        save.mutate({ name: wanted, steps: actions satisfies AutomationAction[] });
      }}
    >
      <FormField
        label={t("buttons.name")}
        hint={t("buttons.nameHint")}
        autoComplete="off"
        maxLength={BUTTON_NAME_MAX}
        required
        value={name}
        error={errors.name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <fieldset ref={stepsBox} className="flex flex-col gap-2">
        <legend className="mb-1 field-label">{t("automation.steps")}</legend>
        <StepsEditor
          steps={steps}
          onChange={(next) => {
            setSteps(next);
            setStepErrors([]);
          }}
          max={AUTOMATION_ACTIONS_MAX}
          people={choices.people}
          labels={choices.labels}
          columns={choices.columns}
          errors={stepErrors}
        />
      </fieldset>
    </FormDialog>
  );
}
