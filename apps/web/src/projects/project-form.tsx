import {
  FORM_INTRO_MAX,
  FORM_LABELS_MAX,
  FORM_TITLE_MAX,
  type ProjectFormInfo,
  type SaveFormRequest,
} from "@hakerl/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ClipboardListIcon, PencilIcon, RefreshCwIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { useStepChoices } from "@/automation/step-names";
import { CopyButton } from "@/components/copy-button";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog, FormDialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { SwitchRow } from "@/components/ui/switch";
import { useFieldErrors } from "@/lib/use-field-errors";
import { Group, GroupRow, Section } from "@/routes/settings/section";

import { formKey, useProjectForm } from "./form-query";

/** Stands for "nobody named" and "no column chosen" in the selects. */
const NONE = "";

/** The address to pass on: the page of the form in this app. */
const formAddress = (token: string) => `${window.location.origin}/forms/${token}`;

const bodyOf = (form: ProjectFormInfo): SaveFormRequest => ({
  enabled: form.enabled,
  title: form.title,
  intro: form.intro,
  askDescription: form.askDescription,
  askDue: form.askDue,
  assigneeId: form.assigneeId,
  columnId: form.columnId,
  labelIds: [...form.labelIds],
});

/**
 * Einstellungen eines Projekts, „Formular“ (E5, spec 4.20): an internal request form
 * with an address of its own. Anybody signed in sends requests through it, also without access
 * to the project; each becomes a task here. Who may edit the project sets it up, switches it on
 * and off and gives it a new address; readers see how it is set up and its address.
 */
export function ProjectFormSection({
  projectId,
  ownerName,
  board,
  canEdit,
}: {
  projectId: string;
  /** The owner gets the requests when nobody is named. */
  ownerName: string;
  /** Whether the project has a board whose column can be chosen (not a list). */
  board: boolean;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const form = useProjectForm(projectId);
  const choices = useStepChoices(projectId);
  const [editing, setEditing] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const settle = (next: ProjectFormInfo) => {
    queryClient.setQueryData(formKey(projectId), next);
  };
  const toggle = useMutation({
    mutationFn: (body: SaveFormRequest) =>
      api<ProjectFormInfo>(`/projects/${projectId}/form`, { method: "PUT", body }),
    onSuccess: settle,
    onError: () => queryClient.invalidateQueries({ queryKey: formKey(projectId) }),
  });
  const renew = useMutation({
    mutationFn: () =>
      api<ProjectFormInfo>(`/projects/${projectId}/form/new-address`, { method: "POST" }),
    onSuccess: settle,
    onSettled: () => {
      setRenewing(false);
    },
  });
  const current = form.data;
  const columnName = (id: string | null) =>
    id === null
      ? t("forms.firstOpen")
      : (choices.columns.find((column) => column.id === id)?.name ?? t("forms.firstOpen"));
  const personName = (id: string | null) =>
    (id === null ? undefined : choices.people.find((person) => person.id === id)?.name) ??
    t("forms.owner", { name: ownerName });
  const labelNames = (ids: readonly string[]) => {
    const names = ids.flatMap((id) => {
      const label = choices.labels.find((entry) => entry.id === id);
      return label ? [label.name] : [];
    });
    return names.length > 0 ? names.join(" · ") : t("forms.noLabels");
  };
  const asked = (info: ProjectFormInfo) =>
    [
      t("forms.field.title"),
      ...(info.askDescription ? [t("forms.field.description")] : []),
      ...(info.askDue ? [t("forms.field.due")] : []),
    ].join(" · ");

  return (
    <Section title={t("forms.title")} hint={t("forms.hint")}>
      <FormError
        message={
          form.error
            ? errorMessage(t, form.error)
            : (toggle.error ?? renew.error)
              ? errorMessage(t, toggle.error ?? renew.error)
              : null
        }
      />
      {form.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {current?.token === null ? (
        <EmptyState
          icon={ClipboardListIcon}
          level={4}
          title={t("forms.emptyTitle")}
          text={t(canEdit ? "forms.emptyText" : "forms.emptyTextReader")}
          action={
            canEdit ? (
              <Button
                ref={editButton}
                type="button"
                variant="secondary"
                onClick={() => {
                  setEditing(true);
                }}
              >
                <ClipboardListIcon aria-hidden="true" />
                {t("forms.create")}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {current?.token ? (
        <>
          <Group label={t("forms.title")}>
            <GroupRow>
              {canEdit ? (
                <SwitchRow
                  rowClassName="w-full"
                  label={t("forms.switch")}
                  description={t("forms.switchHint")}
                  checked={current.enabled}
                  busy={toggle.isPending}
                  onCheckedChange={(enabled) => {
                    toggle.mutate({ ...bodyOf(current), enabled });
                  }}
                />
              ) : (
                <p>{t(current.enabled ? "forms.isOn" : "forms.isOff")}</p>
              )}
            </GroupRow>
            <GroupRow>
              <div className="flex min-w-0 flex-1 basis-60 flex-col">
                <span className="font-medium">{t("forms.address")}</span>
                <Link
                  to={`/forms/${current.token}`}
                  data-form-address
                  className="flex min-h-11 items-center text-sm break-all text-primary underline-offset-4 hover:underline"
                >
                  {formAddress(current.token)}
                </Link>
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <CopyButton value={formAddress(current.token)} what={t("forms.address")} />
                {canEdit ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setRenewing(true);
                    }}
                  >
                    <RefreshCwIcon aria-hidden="true" />
                    {t("forms.newAddress")}
                  </Button>
                ) : null}
              </div>
            </GroupRow>
            <GroupRow>
              <div className="flex min-w-0 flex-1 flex-col gap-1 py-1">
                <span className="font-medium break-words">{current.title}</span>
                {current.intro ? (
                  <span className="text-sm break-words whitespace-pre-line text-muted-foreground">
                    {current.intro}
                  </span>
                ) : null}
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">{t("forms.asks")}</dt>
                  <dd className="break-words">{asked(current)}</dd>
                  {board ? (
                    <>
                      <dt className="text-muted-foreground">{t("forms.column")}</dt>
                      <dd className="break-words">{columnName(current.columnId)}</dd>
                    </>
                  ) : null}
                  <dt className="text-muted-foreground">{t("forms.labels")}</dt>
                  <dd className="break-words">{labelNames(current.labelIds)}</dd>
                  <dt className="text-muted-foreground">{t("forms.assignee")}</dt>
                  <dd className="break-words">{personName(current.assigneeId)}</dd>
                </dl>
              </div>
            </GroupRow>
          </Group>
          {canEdit ? (
            <div>
              <Button
                ref={editButton}
                type="button"
                variant="secondary"
                onClick={() => {
                  setEditing(true);
                }}
              >
                <PencilIcon aria-hidden="true" />
                {t("forms.edit")}
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
      {canEdit && current ? (
        <>
          <FormDialogOf
            key={editing ? "open" : "closed"}
            projectId={projectId}
            open={editing}
            form={current}
            board={board}
            ownerName={ownerName}
            choices={choices}
            onClose={() => {
              setEditing(false);
            }}
            onSaved={settle}
            returnFocus={() => editButton.current}
          />
          <ConfirmDialog
            open={renewing}
            onOpenChange={(next) => {
              if (!next) setRenewing(false);
            }}
            title={t("forms.newAddressTitle")}
            text={t("forms.newAddressText")}
            confirmLabel={t("forms.newAddress")}
            pending={renew.isPending}
            onConfirm={() => {
              renew.mutate();
            }}
          />
        </>
      ) : null}
    </Section>
  );
}

/** „Formular einrichten“: title, introduction, the fields asked for, column, labels, person. */
function FormDialogOf({
  projectId,
  open,
  form,
  board,
  ownerName,
  choices,
  onClose,
  onSaved,
  returnFocus,
}: {
  projectId: string;
  open: boolean;
  form: ProjectFormInfo;
  board: boolean;
  ownerName: string;
  choices: ReturnType<typeof useStepChoices>;
  onClose: () => void;
  onSaved: (form: ProjectFormInfo) => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const id = useId();
  const isNew = form.token === null;
  const [title, setTitle] = useState(isNew ? t("forms.defaultTitle") : form.title);
  const [intro, setIntro] = useState(form.intro);
  const [askDescription, setAskDescription] = useState(form.askDescription);
  const [askDue, setAskDue] = useState(form.askDue);
  const [columnId, setColumnId] = useState(form.columnId ?? NONE);
  const [assigneeId, setAssigneeId] = useState(form.assigneeId ?? NONE);
  const [labelIds, setLabelIds] = useState<string[]>([...form.labelIds]);
  const { form: formRef, errors, check } = useFieldErrors<"title">();
  const save = useMutation({
    mutationFn: (body: SaveFormRequest) =>
      api<ProjectFormInfo>(`/projects/${projectId}/form`, { method: "PUT", body }),
    onSuccess: (next) => {
      onSaved(next);
      onClose();
    },
  });
  const openColumns = choices.columns.filter((column) => !column.done);
  const full = labelIds.length >= FORM_LABELS_MAX;
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      formRef={formRef}
      title={t("forms.editTitle")}
      submitLabel={isNew ? t("forms.submitNew") : t("common.save")}
      pending={save.isPending}
      error={save.error ? errorMessage(t, save.error) : null}
      returnFocus={returnFocus}
      onSubmit={() => {
        const wanted = title.trim();
        if (!check({ title: !wanted && t("forms.titleMissing") })) return;
        save.mutate({
          // A new form starts switched on: it is set up to be used.
          enabled: isNew ? true : form.enabled,
          title: wanted,
          intro: intro.trim(),
          askDescription,
          askDue,
          assigneeId: assigneeId === NONE ? null : assigneeId,
          columnId: !board || columnId === NONE ? null : columnId,
          labelIds,
        });
      }}
    >
      <FormField
        label={t("forms.formTitle")}
        hint={t("forms.formTitleHint")}
        autoComplete="off"
        maxLength={FORM_TITLE_MAX}
        required
        value={title}
        error={errors.title}
        onChange={(event) => {
          setTitle(event.target.value);
        }}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-intro`} className="field-label">
          {t("forms.intro")}
        </label>
        <Textarea
          id={`${id}-intro`}
          aria-describedby={`${id}-intro-hint`}
          maxLength={FORM_INTRO_MAX}
          rows={3}
          value={intro}
          onChange={(event) => {
            setIntro(event.target.value);
          }}
        />
        <p id={`${id}-intro-hint`} className="text-sm text-muted-foreground">
          {t("forms.introHint")}
        </p>
      </div>
      <fieldset className="flex flex-col">
        <legend className="mb-1 field-label">{t("forms.asks")}</legend>
        <p className="text-sm text-muted-foreground">{t("forms.titleAlways")}</p>
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5">
          <Checkbox
            checked={askDescription}
            onChange={(event) => {
              setAskDescription(event.target.checked);
            }}
          />
          <span>{t("forms.field.description")}</span>
        </label>
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5">
          <Checkbox
            checked={askDue}
            onChange={(event) => {
              setAskDue(event.target.checked);
            }}
          />
          <span>{t("forms.field.due")}</span>
        </label>
      </fieldset>
      {board ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-column`} className="field-label">
            {t("forms.column")}
          </label>
          <Select
            id={`${id}-column`}
            value={columnId}
            onValueChange={setColumnId}
            options={[
              { value: NONE, label: t("forms.firstOpen") },
              ...openColumns.map((column) => ({ value: column.id, label: column.name })),
            ]}
          />
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-assignee`} className="field-label">
          {t("forms.assignee")}
        </label>
        <Select
          id={`${id}-assignee`}
          aria-describedby={`${id}-assignee-hint`}
          value={assigneeId}
          onValueChange={setAssigneeId}
          options={[
            { value: NONE, label: t("forms.owner", { name: ownerName }) },
            ...choices.people.map((person) => ({ value: person.id, label: person.name })),
          ]}
        />
        <p id={`${id}-assignee-hint`} className="text-sm text-muted-foreground">
          {t("forms.assigneeHint")}
        </p>
      </div>
      {choices.labels.length > 0 ? (
        <fieldset className="flex flex-col">
          <legend className="mb-1 field-label">{t("forms.labels")}</legend>
          <p className="text-sm text-muted-foreground">
            {t("forms.labelsHint", { max: FORM_LABELS_MAX })}
          </p>
          <div className="flex flex-wrap gap-x-5">
            {choices.labels.map((label) => {
              const checked = labelIds.includes(label.id);
              return (
                <label
                  key={label.id}
                  className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5"
                >
                  <Checkbox
                    checked={checked}
                    disabled={!checked && full}
                    onChange={(event) => {
                      const on = event.target.checked;
                      setLabelIds((ids) =>
                        on ? [...ids, label.id] : ids.filter((entry) => entry !== label.id),
                      );
                    }}
                  />
                  <span className="break-words">{label.name}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}
    </FormDialog>
  );
}
