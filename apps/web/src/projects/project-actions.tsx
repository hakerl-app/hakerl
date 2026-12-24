import type { ProjectInfo } from "@hakerl/shared";
import { ArchiveIcon } from "lucide-react";
import type { RefObject } from "react";
import { useTranslation } from "react-i18next";

import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";

import type { useProjectArchive } from "./queries";

type Archive = ReturnType<typeof useProjectArchive>;

type ExpectChange = (change: "archived" | "restored") => void;

interface ArchiveNoticeProps {
  project: ProjectInfo;
  /** The element that takes the focus when the project was archived or restored. */
  box: RefObject<HTMLDivElement | null>;
  /** True right after the project was restored: said in words in place of the notice. */
  restored: boolean;
  onChange: ExpectChange;
  archive: Archive;
}

/** Says that the project is archived and lets its owner bring it back. */
export function ArchiveNotice({ project, box, restored, onChange, archive }: ArchiveNoticeProps) {
  const { t } = useTranslation();
  const user = useUser();
  const archived = project.archivedAt !== null;
  const { restore } = archive;
  return (
    <div
      ref={box}
      tabIndex={-1}
      className={
        archived || restored
          ? "flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border bg-card p-3"
          : // Nothing to show: no box, so that it adds no gap above the tasks.
            "contents"
      }
    >
      {archived ? (
        <>
          <p className="flex min-w-0 flex-1 basis-56 items-center gap-2 font-medium">
            <ArchiveIcon aria-hidden="true" className="size-4.5 shrink-0" />
            {t(
              project.kind === "LIST" ? "projects.archived.bannerList" : "projects.archived.banner",
            )}
          </p>
          {project.owner.id === user.id ? (
            <Button
              type="button"
              variant="secondary"
              disabled={restore.isPending}
              onClick={() => {
                onChange("restored");
                restore.mutate(project.id);
              }}
            >
              {t("projects.archived.restore")}
            </Button>
          ) : null}
        </>
      ) : null}
      <p role="status" className={restored ? "font-medium" : "sr-only"}>
        {restored ? t("projects.archived.restored", { name: project.name }) : ""}
      </p>
      {/* A refused restore says so here, next to the button that asked for it. */}
      {archived && restore.error ? (
        <div className="basis-full">
          <FormError message={errorMessage(t, restore.error)} />
        </div>
      ) : null}
    </div>
  );
}
