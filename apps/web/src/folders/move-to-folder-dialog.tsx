import type { ProjectInfo } from "@hakerl/shared";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { FormDialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { useOfferUndo } from "@/layout/undo-context";

import { useFolderMutations, useFolders } from "./queries";

/**
 * "In Ordner verschieben" from the menu of a project or list (V63): the way into a folder
 * with the keyboard and on a phone, where nothing is dragged in the sidebar. Folders are
 * personal; the choice changes nothing for anybody else.
 */
export function MoveToFolderDialog({
  project,
  open,
  onOpenChange,
  returnFocus,
}: {
  project: Pick<ProjectInfo, "id" | "name">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const folders = useFolders();
  const { place } = useFolderMutations();
  const offerUndo = useOfferUndo();
  const selectId = useId();
  const current = folders.data?.find((folder) => folder.projectIds.includes(project.id)) ?? null;
  const [chosen, setChosen] = useState(current?.id ?? "");
  // Each opening starts from where the project lies now (set while rendering, as React advises).
  const [openedWith, setOpenedWith] = useState(false);
  if (open !== openedWith) {
    setOpenedWith(open);
    if (open) setChosen(current?.id ?? "");
  }
  const change = (next: boolean) => {
    if (!next) place.reset();
    onOpenChange(next);
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={change}
      title={t("folders.moveTitle", { name: project.name })}
      submitLabel={t("folders.move")}
      pending={place.isPending}
      error={place.error ? errorMessage(t, place.error) : null}
      returnFocus={returnFocus}
      onSubmit={() => {
        const target = folders.data?.find((folder) => folder.id === chosen) ?? null;
        if ((target?.id ?? null) === (current?.id ?? null)) {
          change(false);
          return;
        }
        place.mutate(
          { projectId: project.id, folderId: target?.id ?? null },
          {
            onSuccess: () => {
              change(false);
              offerUndo({
                text: target
                  ? t("folders.moved", { name: project.name, folder: target.name })
                  : t("folders.movedOut", { name: project.name }),
                undo: () =>
                  place.mutateAsync({ projectId: project.id, folderId: current?.id ?? null }),
              });
            },
          },
        );
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={selectId} className="field-label">
          {t("folders.field")}
        </label>
        <Select
          id={selectId}
          value={chosen}
          onValueChange={setChosen}
          options={[
            { value: "", label: t("folders.none") },
            ...(folders.data ?? []).map((folder) => ({ value: folder.id, label: folder.name })),
          ]}
        />
      </div>
    </FormDialog>
  );
}
