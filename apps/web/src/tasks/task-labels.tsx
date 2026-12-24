import { LABEL_COLORS, type TaskDetails } from "@hakerl/shared";
import { PlusIcon } from "lucide-react";
import { type SyntheticEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { ColorSelect } from "@/components/color-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useFocusSwap } from "@/lib/use-focus-swap";
import { usePendingChoice } from "@/lib/use-pending-choice";

import { LabelChip } from "./label-chip";
import { useCreateLabel, useLabels, useUpdateTask } from "./queries";
import { Checkbox } from "@/components/ui/checkbox";

/** Labels of a task (A9): toggle existing labels, or create a new one and add it at once. */
export function TaskLabels({ task }: { task: TaskDetails }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const update = useUpdateTask(task.id);
  const create = useCreateLabel();
  const [name, setName] = useState("");
  const [color, setColor] = useState(LABEL_COLORS[0] ?? "");
  const colorId = useId();
  // The form for a new label is closed until it is asked for (U12); the focus goes into it
  // and back to the button.
  const [creating, setCreating] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  useFocusSwap(creating, nameField, opener);
  // Shown at once and never switched off (the focus would be lost): a second label ticked
  // right away builds on the first tick.
  const chosen = usePendingChoice<readonly string[]>(task.labels.map((label) => label.id));
  const selected = new Set(chosen.value);
  const failure = create.error ?? update.error;

  const setLabels = (ids: string[]) => {
    update.mutate({ id: task.id, changes: { labelIds: ids } }, { onSettled: chosen.choose(ids) });
  };
  const onCreate = (event: SyntheticEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    create.mutate(
      { name, color },
      {
        onSuccess: (label) => {
          setName("");
          setCreating(false);
          setLabels([...selected, label.id]);
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {labels.data?.length === 0 ? (
        <p className="text-muted-foreground">{t("tasks.labels.none")}</p>
      ) : null}
      <fieldset>
        <legend className="sr-only">{t("tasks.labels.legend")}</legend>
        <div className="flex flex-wrap gap-x-4">
          {labels.data?.map((label) => (
            <label key={label.id} className="flex min-h-11 cursor-pointer items-center gap-2">
              <Checkbox
                checked={selected.has(label.id)}
                onChange={(event) => {
                  const next = new Set(selected);
                  if (event.target.checked) next.add(label.id);
                  else next.delete(label.id);
                  setLabels([...next]);
                }}
              />
              <LabelChip label={label} />
            </label>
          ))}
        </div>
      </fieldset>
      {creating ? (
        <form className="flex flex-wrap items-end gap-2" onSubmit={onCreate}>
          <Input
            ref={nameField}
            aria-label={t("tasks.labels.newName")}
            placeholder={t("tasks.labels.newName")}
            className="min-w-40 flex-1"
            maxLength={40}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          <div className="flex flex-col gap-1">
            <label htmlFor={colorId} className="field-label">
              {t("tasks.labels.color")}
            </label>
            <ColorSelect
              id={colorId}
              className="w-auto min-w-36"
              value={color}
              onValueChange={setColor}
              colors={LABEL_COLORS}
            />
          </div>
          <Button type="submit" variant="secondary" disabled={create.isPending || !name.trim()}>
            {t("tasks.labels.create")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setCreating(false);
            }}
          >
            {t("common.cancel")}
          </Button>
        </form>
      ) : (
        <Button
          ref={opener}
          type="button"
          variant="secondary"
          className="self-start"
          onClick={() => {
            setCreating(true);
          }}
        >
          <PlusIcon aria-hidden="true" />
          {t("tasks.labels.new")}
        </Button>
      )}
    </div>
  );
}
