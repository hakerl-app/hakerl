import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { FormError } from "@/components/form-error";
import { Select } from "@/components/ui/select";

import { useFolderMutations, useFolders } from "./queries";

/**
 * The folder the user keeps a project or list in (B5). Folders are personal, so this is
 * offered whatever the role.
 */
export function ProjectFolder({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const folders = useFolders();
  const { place } = useFolderMutations();
  const selectId = useId();
  const current = folders.data?.find((folder) => folder.projectIds.includes(projectId));

  return (
    <div className="flex max-w-md flex-col gap-2">
      <FormError message={place.error ? errorMessage(t, place.error) : null} />
      <label htmlFor={selectId} className="sr-only">
        {t("folders.ofProject")}
      </label>
      <Select
        id={selectId}
        value={current?.id ?? ""}
        // Busy, not switched off: the focus stays on the select after a choice.
        busy={place.isPending || folders.isPending}
        onValueChange={(value) => {
          place.mutate({ projectId, folderId: value || null });
        }}
        options={[
          { value: "", label: t("folders.none") },
          ...(folders.data ?? []).map((folder) => ({ value: folder.id, label: folder.name })),
        ]}
      />
      <Link
        to="/folders"
        className="flex min-h-11 items-center self-start rounded-md font-medium text-secondary-foreground underline"
      >
        {t("folders.manage")}
      </Link>
    </div>
  );
}
