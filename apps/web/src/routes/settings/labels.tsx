import {
  type CreateLabelRequest,
  LABEL_COLORS,
  type LabelInfo,
  type UpdateLabelRequest,
} from "@hakerl/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, TagIcon, Trash2Icon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { InlineName } from "@/components/inline-name";
import { Button } from "@/components/ui/button";
import { ColorDot, ColorSelect } from "@/components/color-select";
import { ConfirmDialog, FormDialog } from "@/components/ui/dialog";
import { RowMenu } from "@/components/ui/menu";
import { useFieldErrors } from "@/lib/use-field-errors";
import { useLabels } from "@/tasks/queries";

import { Group, GroupRow, PageHead } from "./section";

/**
 * Einstellungen → Labels (A9, admins only). The list comes first (V12): a label is created
 * in a dialog and renamed right in its row; its colour is a choice that takes effect at once,
 * and deleting stands in the menu of the row.
 */
export function LabelsPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const labels = useLabels();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<LabelInfo | null>(null);
  const menus = useRef(new Map<string, HTMLButtonElement>());
  const askedFrom = useRef<string | null>(null);

  // Tasks carry a copy of their labels, so every cached task and board is stale after a change.
  const refresh = () => queryClient.invalidateQueries();
  const update = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateLabelRequest }) =>
      api<LabelInfo>(`/labels/${id}`, { method: "PATCH", body: changes }),
    onSettled: refresh,
  });
  // Names change in their row; how that went is said there (V11), not above the page.
  const rename = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateLabelRequest }) =>
      api<LabelInfo>(`/labels/${id}`, { method: "PATCH", body: changes }),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/labels/${id}`, { method: "DELETE" }),
    onSettled: refresh,
  });
  const failure = labels.error ?? update.error ?? remove.error;
  // The button at the top: where the focus goes when its row or the empty list is gone.
  const createButton = useRef<HTMLButtonElement>(null);
  const open = () => {
    setCreating(true);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHead
        title={t("settings.labels.title")}
        hint={t("settings.labels.hint")}
        action={
          <Button ref={createButton} type="button" onClick={open}>
            <PlusIcon aria-hidden="true" />
            {t("settings.labels.create")}
          </Button>
        }
      />
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {labels.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {labels.data?.length === 0 ? (
        <EmptyState
          icon={TagIcon}
          level={3}
          title={t("settings.labels.emptyTitle")}
          text={t("settings.labels.empty")}
          action={
            <Button type="button" variant="secondary" onClick={open}>
              <PlusIcon aria-hidden="true" />
              {t("settings.labels.create")}
            </Button>
          }
        />
      ) : null}
      {labels.data && labels.data.length > 0 ? (
        <Group as="ul" label={t("settings.labels.title")}>
          {labels.data.map((label) => (
            <GroupRow as="li" key={label.id} className="min-h-13">
              <div className="flex min-w-0 flex-1 basis-40 items-center gap-2.5">
                <ColorDot color={label.color} />
                <InlineName
                  value={label.name}
                  maxLength={40}
                  label={t("settings.renameLabel", { name: label.name })}
                  fieldLabel={t("settings.nameOf", { name: label.name })}
                  onSave={(name) => rename.mutateAsync({ id: label.id, changes: { name } })}
                />
              </div>
              <div className="ml-auto flex items-center gap-1">
                {/* A choice takes effect at once (V11). */}
                <ColorSelect
                  aria-label={t("settings.labels.colorOf", { name: label.name })}
                  variant="row"
                  className="w-auto px-2 text-muted-foreground"
                  value={label.color}
                  busy={update.isPending}
                  onValueChange={(color) => {
                    update.mutate({ id: label.id, changes: { color } });
                  }}
                  colors={LABEL_COLORS}
                />
                <RowMenu
                  ref={(button) => {
                    if (button) menus.current.set(label.id, button);
                    else menus.current.delete(label.id);
                  }}
                  label={t("settings.menuOf", { name: label.name })}
                  entries={[
                    {
                      label: t("common.delete"),
                      icon: Trash2Icon,
                      danger: true,
                      handsOn: true,
                      onSelect: () => {
                        askedFrom.current = label.id;
                        setDeleting(label);
                      },
                    },
                  ]}
                />
              </div>
            </GroupRow>
          ))}
        </Group>
      ) : null}
      <CreateLabelDialog
        // The empty list and its button are gone once the first entry is there.
        returnFocus={() => createButton.current}
        open={creating}
        onOpenChange={setCreating}
        onCreated={() => {
          void refresh();
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null);
        }}
        title={t("settings.labels.deleteTitle", { name: deleting?.name ?? "" })}
        text={t("settings.labels.deleteText")}
        confirmLabel={t("common.delete")}
        pending={remove.isPending}
        returnFocus={() => menus.current.get(askedFrom.current ?? "") ?? createButton.current}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate(deleting.id, {
            onSettled: () => {
              setDeleting(null);
            },
          });
        }}
      />
    </div>
  );
}

/** The dialog for a new label: its name and its colour. */
function CreateLabelDialog({
  returnFocus,
  open,
  onOpenChange,
  onCreated,
}: {
  returnFocus: () => HTMLElement | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [color, setColor] = useState(LABEL_COLORS[0] ?? "");
  const colorId = useId();
  // The main button is never switched off in advance: a click says at the field what is missing.
  const { form, errors, check, clear } = useFieldErrors<"name">();
  const create = useMutation({
    mutationFn: (body: CreateLabelRequest) => api<LabelInfo>("/labels", { method: "POST", body }),
  });
  const change = (next: boolean) => {
    if (!next) {
      // The next opening starts fresh.
      setName("");
      setColor(LABEL_COLORS[0] ?? "");
      check({});
      create.reset();
    }
    onOpenChange(next);
  };
  return (
    <FormDialog
      returnFocus={returnFocus}
      open={open}
      onOpenChange={change}
      formRef={form}
      title={t("settings.labels.create")}
      submitLabel={t("settings.labels.create")}
      pending={create.isPending}
      error={create.error ? errorMessage(t, create.error) : null}
      onSubmit={() => {
        if (!check({ name: !name.trim() && t("validation.name") })) return;
        create.mutate(
          { name, color },
          {
            onSuccess: () => {
              change(false);
              onCreated();
            },
          },
        );
      }}
    >
      <FormField
        label={t("common.name")}
        name="new-label-name"
        autoComplete="off"
        required
        maxLength={40}
        error={errors.name}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          clear("name");
        }}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={colorId} className="field-label">
          {t("settings.labels.color")}
        </label>
        <ColorSelect
          id={colorId}
          className="max-w-50"
          value={color}
          onValueChange={setColor}
          colors={LABEL_COLORS}
        />
      </div>
    </FormDialog>
  );
}
