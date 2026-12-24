import {
  type CreateFieldRequest,
  FIELD_NAME_MAX,
  FIELD_OPTIONS_MAX,
  type FieldKind,
  type ProjectFieldInfo,
  type UpdateFieldRequest,
} from "@hakerl/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CalendarIcon,
  HashIcon,
  ListChecksIcon,
  type LucideIcon,
  PlusIcon,
  RowsIcon,
  TextIcon,
  Trash2Icon,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { InlineName } from "@/components/inline-name";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, FormDialog } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { RowMenu } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { useFieldErrors } from "@/lib/use-field-errors";
import { Group, GroupRow, Section } from "@/routes/settings/section";

import { fieldsKey, useProjectFields } from "./fields-query";

const KIND_ICON: Record<FieldKind, LucideIcon> = {
  TEXT: TextIcon,
  NUMBER: HashIcon,
  CHOICE: ListChecksIcon,
  DATE: CalendarIcon,
};

/** The values of a choice, one per line, without empty lines and without the same twice. */
const linesOf = (text: string) => [
  ...new Map(
    text
      .split("\n")
      .map((line) => line.trim().slice(0, FIELD_NAME_MAX))
      .filter((line) => line !== "")
      .map((line) => [line.toLocaleLowerCase("de"), line]),
  ).values(),
];

/**
 * Einstellungen eines Projekts, „Felder“ (A15, spec 4.19): the own fields of the
 * project as a group. Who may edit the project adds, renames, orders and deletes them; a choice
 * gets its values one per line. Readers see the list.
 */
export function ProjectFieldsSection({
  projectId,
  canEdit,
}: {
  projectId: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const fields = useProjectFields(projectId);
  const [creating, setCreating] = useState(false);
  const [values, setValues] = useState<ProjectFieldInfo | null>(null);
  const [deleting, setDeleting] = useState<ProjectFieldInfo | null>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const settle = (list: ProjectFieldInfo[]) => {
    queryClient.setQueryData(fieldsKey(projectId), list);
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: fieldsKey(projectId) });
  const update = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateFieldRequest }) =>
      api<ProjectFieldInfo[]>(`/fields/${id}`, { method: "PATCH", body: changes }),
    onSuccess: settle,
  });
  const order = useMutation({
    mutationFn: (ids: string[]) =>
      api<ProjectFieldInfo[]>(`/projects/${projectId}/fields/order`, {
        method: "PUT",
        body: { ids },
      }),
    onSuccess: settle,
    onError: () => refresh(),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<undefined>(`/fields/${id}`, { method: "DELETE" }),
    onSettled: async () => {
      await refresh();
      await queryClient.invalidateQueries({ queryKey: ["board", projectId] });
    },
  });
  const list = fields.data ?? [];
  const move = (from: number, to: number) => {
    const ids = list.map((field) => field.id);
    const [moved] = ids.splice(from, 1);
    if (moved === undefined) return;
    ids.splice(to, 0, moved);
    order.mutate(ids);
  };

  return (
    <Section title={t("fields.title")} hint={t("fields.hint")}>
      <FormError
        message={
          fields.error
            ? errorMessage(t, fields.error)
            : (update.error ?? order.error ?? remove.error)
              ? errorMessage(t, update.error ?? order.error ?? remove.error)
              : null
        }
      />
      {canEdit && list.length > 0 ? (
        <div>
          <Button
            ref={createButton}
            type="button"
            variant="secondary"
            onClick={() => {
              setCreating(true);
            }}
          >
            <PlusIcon aria-hidden="true" />
            {t("fields.create")}
          </Button>
        </div>
      ) : null}
      {fields.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {fields.isSuccess && list.length === 0 ? (
        <EmptyState
          icon={RowsIcon}
          level={4}
          title={t("fields.emptyTitle")}
          text={t("fields.emptyText")}
          action={
            canEdit ? (
              <Button
                ref={createButton}
                type="button"
                variant="secondary"
                onClick={() => {
                  setCreating(true);
                }}
              >
                <PlusIcon aria-hidden="true" />
                {t("fields.create")}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {list.length > 0 ? (
        <Group as="ul" label={t("fields.title")}>
          {list.map((field, place) => {
            const Icon = KIND_ICON[field.kind];
            return (
              <GroupRow as="li" key={field.id} className="min-h-13">
                <div className="flex min-w-0 flex-1 basis-40 items-center gap-2.5">
                  <Icon aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
                  <div className="flex min-w-0 flex-1 flex-col">
                    {canEdit ? (
                      <InlineName
                        value={field.name}
                        maxLength={FIELD_NAME_MAX}
                        label={t("settings.renameLabel", { name: field.name })}
                        fieldLabel={t("fields.nameOf", { name: field.name })}
                        onSave={(name) => update.mutateAsync({ id: field.id, changes: { name } })}
                      />
                    ) : (
                      <span className="font-medium break-words">{field.name}</span>
                    )}
                    <span className="text-sm break-words text-muted-foreground">
                      {field.kind === "CHOICE"
                        ? t("fields.choiceOf", {
                            values: field.options.map((option) => option.name).join(", "),
                          })
                        : t(`fields.kind.${field.kind}`)}
                    </span>
                  </div>
                </div>
                {canEdit ? (
                  <div className="ml-auto flex items-center gap-1">
                    <RowMenu
                      label={t("settings.menuOf", { name: field.name })}
                      entries={[
                        ...(field.kind === "CHOICE"
                          ? [
                              {
                                label: t("fields.values"),
                                icon: ListChecksIcon,
                                handsOn: true,
                                onSelect: () => {
                                  setValues(field);
                                },
                              },
                            ]
                          : []),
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
                            setDeleting(field);
                          },
                        },
                      ]}
                    />
                  </div>
                ) : null}
              </GroupRow>
            );
          })}
        </Group>
      ) : null}
      {canEdit ? (
        <>
          <CreateFieldDialog
            projectId={projectId}
            open={creating}
            onOpenChange={setCreating}
            onCreated={settle}
            returnFocus={() => createButton.current}
          />
          <ValuesDialog
            field={values}
            onClose={() => {
              setValues(null);
            }}
            save={(field, options) => update.mutateAsync({ id: field.id, changes: { options } })}
          />
          <ConfirmDialog
            open={deleting !== null}
            onOpenChange={(next) => {
              if (!next) setDeleting(null);
            }}
            title={t("fields.deleteTitle", { name: deleting?.name ?? "" })}
            text={
              deleting && deleting.used > 0
                ? t("fields.deleteUsed", { count: deleting.used })
                : t("fields.deleteUnused")
            }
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

/** „Feld anlegen“: name, kind and, for a choice, its values one per line. */
function CreateFieldDialog({
  projectId,
  open,
  onOpenChange,
  onCreated,
  returnFocus,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (list: ProjectFieldInfo[]) => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<FieldKind>("TEXT");
  const [options, setOptions] = useState("");
  const optionsId = useId();
  const { form, errors, check } = useFieldErrors<"name" | "options">();
  const create = useMutation({
    mutationFn: (body: CreateFieldRequest) =>
      api<ProjectFieldInfo[]>(`/projects/${projectId}/fields`, { method: "POST", body }),
    onSuccess: onCreated,
  });
  const change = (next: boolean) => {
    if (!next) {
      setName("");
      setKind("TEXT");
      setOptions("");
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
      title={t("fields.create")}
      submitLabel={t("fields.submit")}
      pending={create.isPending}
      error={create.error ? errorMessage(t, create.error) : null}
      returnFocus={returnFocus}
      onSubmit={() => {
        const wanted = name.trim();
        const values = linesOf(options);
        if (
          !check({
            name: !wanted && t("validation.name"),
            options:
              kind === "CHOICE" &&
              (values.length === 0
                ? t("fields.optionsMissing")
                : values.length > FIELD_OPTIONS_MAX && t("fields.optionsTooMany")),
          })
        ) {
          return;
        }
        create.mutate(
          { name: wanted, kind, ...(kind === "CHOICE" ? { options: values } : {}) },
          {
            onSuccess: () => {
              change(false);
            },
          },
        );
      }}
    >
      <FormField
        label={t("fields.name")}
        autoComplete="off"
        maxLength={FIELD_NAME_MAX}
        required
        value={name}
        error={errors.name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <div className="flex flex-col gap-1.5">
        <span className="field-label" id={`${optionsId}-kind`}>
          {t("fields.kindLabel")}
        </span>
        <Select
          aria-labelledby={`${optionsId}-kind`}
          value={kind}
          onValueChange={setKind}
          options={(["TEXT", "NUMBER", "CHOICE", "DATE"] as const).map((value) => ({
            value,
            label: t(`fields.kind.${value}`),
          }))}
        />
      </div>
      {kind === "CHOICE" ? (
        <OptionsField id={optionsId} value={options} onChange={setOptions} error={errors.options} />
      ) : null}
    </FormDialog>
  );
}

/** The values of a choice, one per line; the help says what happens to values that go. */
function OptionsField({
  id,
  value,
  onChange,
  error,
  removing = false,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | undefined;
  removing?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="field-label">
        {t("fields.options")}
      </label>
      <Textarea
        id={id}
        rows={5}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint`}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      <p
        id={`${id}-hint`}
        className={error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}
      >
        {error ?? (removing ? t("fields.optionsRemoveHint") : t("fields.optionsHint"))}
      </p>
    </div>
  );
}

/** „Werte“ of a choice: the list one per line; kept names keep their tasks. */
function ValuesDialog({
  field,
  onClose,
  save,
}: {
  field: ProjectFieldInfo | null;
  onClose: () => void;
  save: (field: ProjectFieldInfo, options: { id?: string; name: string }[]) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const shown = text ?? field?.options.map((option) => option.name).join("\n") ?? "";
  const close = () => {
    setText(null);
    setError(null);
    onClose();
  };
  return (
    <FormDialog
      open={field !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={t("fields.valuesOf", { name: field?.name ?? "" })}
      submitLabel={t("common.save")}
      pending={pending}
      error={error}
      onSubmit={() => {
        if (!field) return;
        const names = linesOf(shown);
        if (names.length === 0 || names.length > FIELD_OPTIONS_MAX) {
          setError(names.length === 0 ? t("fields.optionsMissing") : t("fields.optionsTooMany"));
          return;
        }
        // A value keeps its id, and with it its tasks, while its name stays.
        const known = new Map(
          field.options.map((option) => [option.name.toLocaleLowerCase("de"), option.id]),
        );
        const options = names.map((name) => {
          const kept = known.get(name.toLocaleLowerCase("de"));
          return kept ? { id: kept, name } : { name };
        });
        setPending(true);
        save(field, options)
          .then(close)
          .catch((failure: unknown) => {
            setError(errorMessage(t, failure));
          })
          .finally(() => {
            setPending(false);
          });
      }}
    >
      <OptionsField id={id} value={shown} onChange={setText} removing />
    </FormDialog>
  );
}
