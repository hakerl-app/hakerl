import type { SavedFilterInfo } from "@hakerl/shared";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  FilterIcon,
  PinIcon,
  PinOffIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { InlineName } from "@/components/inline-name";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { RowMenu } from "@/components/ui/menu";
import { Group, GroupRow, PageHead } from "@/routes/settings/section";

import { useSavedFilterMutations, useSavedFilters } from "./queries";
import { savedFilterPath } from "./saved-filter-path";

/**
 * The user's saved filters (B7): open one, rename it in its row, pin it to the sidebar or take
 * it off (G6), move it up or down, delete it. New filters are saved in the window "Filter" of
 * a project.
 */
export function SavedFiltersPage() {
  const { t } = useTranslation();
  const filters = useSavedFilters();
  const { update, remove } = useSavedFilterMutations();
  // Names change in their row; how that went is said there (V11), not above the page.
  const { update: rename } = useSavedFilterMutations();
  const [deleting, setDeleting] = useState<SavedFilterInfo | null>(null);
  const menus = useRef(new Map<string, HTMLButtonElement>());
  const askedFrom = useRef<string | null>(null);
  const failure = filters.error ?? update.error ?? remove.error;
  const count = filters.data?.length ?? 0;

  return (
    <div className="flex max-w-160 flex-col gap-4">
      <PageHead title={t("savedFilters.heading")} hint={t("savedFilters.hint")} />
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {filters.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {filters.data?.length === 0 ? (
        <EmptyState
          icon={FilterIcon}
          level={3}
          title={t("empty.savedFilters.title")}
          text={t("empty.savedFilters.text")}
          action={
            <Button asChild variant="secondary">
              <Link to="/projects">{t("empty.toProjects")}</Link>
            </Button>
          }
        />
      ) : null}
      {filters.data && filters.data.length > 0 ? (
        <Group as="ul" label={t("savedFilters.heading")}>
          {filters.data.map((saved, place) => (
            <GroupRow as="li" key={saved.id} className="min-h-13">
              <div className="flex min-w-0 flex-1 basis-40 items-center gap-2.5">
                <FilterIcon
                  aria-hidden="true"
                  className="size-4.5 shrink-0 text-muted-foreground"
                />
                <div className="flex min-w-0 flex-1 flex-col">
                  <InlineName
                    value={saved.name}
                    maxLength={60}
                    label={t("settings.renameLabel", { name: saved.name })}
                    fieldLabel={t("savedFilters.nameOf", { name: saved.name })}
                    onSave={(name) => rename.mutateAsync({ id: saved.id, changes: { name } })}
                  />
                  <span className="text-sm text-muted-foreground">
                    {saved.projectId === null
                      ? t("savedFilters.everywhere")
                      : (saved.projectName ?? t("savedFilters.projectGone"))}
                    {saved.pinned ? ` · ${t("savedFilters.pinned")}` : ""}
                  </span>
                </div>
              </div>
              <div className="ml-auto flex items-center gap-1">
                {saved.projectId !== null && saved.projectName === null ? null : (
                  <Button asChild variant="plain" tone="quiet">
                    <Link
                      to={savedFilterPath(saved)}
                      aria-label={t("savedFilters.openNamed", { name: saved.name })}
                    >
                      {t("savedFilters.open")}
                      <ChevronRightIcon aria-hidden="true" />
                    </Link>
                  </Button>
                )}
                <RowMenu
                  ref={(button) => {
                    if (button) menus.current.set(saved.id, button);
                    else menus.current.delete(saved.id);
                  }}
                  label={t("settings.menuOf", { name: saved.name })}
                  entries={[
                    saved.pinned
                      ? {
                          label: t("favorites.unpin"),
                          icon: PinOffIcon,
                          onSelect: () => {
                            update.mutate({ id: saved.id, changes: { pinned: false } });
                          },
                        }
                      : {
                          label: t("favorites.pin"),
                          icon: PinIcon,
                          onSelect: () => {
                            update.mutate({ id: saved.id, changes: { pinned: true } });
                          },
                        },
                    {
                      label: t("folders.up"),
                      icon: ArrowUpIcon,
                      disabled: update.isPending || place === 0,
                      onSelect: () => {
                        update.mutate({ id: saved.id, changes: { position: place - 1 } });
                      },
                    },
                    {
                      label: t("folders.down"),
                      icon: ArrowDownIcon,
                      disabled: update.isPending || place === count - 1,
                      onSelect: () => {
                        update.mutate({ id: saved.id, changes: { position: place + 1 } });
                      },
                    },
                    {
                      label: t("common.delete"),
                      icon: Trash2Icon,
                      danger: true,
                      handsOn: true,
                      onSelect: () => {
                        askedFrom.current = saved.id;
                        setDeleting(saved);
                      },
                    },
                  ]}
                />
              </div>
            </GroupRow>
          ))}
        </Group>
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null);
        }}
        title={t("savedFilters.deleteTitle", { name: deleting?.name ?? "" })}
        text={t("savedFilters.deleteText")}
        confirmLabel={t("common.delete")}
        pending={remove.isPending}
        // The row is gone after deleting: the focus goes to the menu of a row that stays.
        returnFocus={() =>
          menus.current.get(askedFrom.current ?? "") ??
          [...menus.current.values()][0] ??
          document.getElementById("main")
        }
        onConfirm={() => {
          if (!deleting) return;
          const id = deleting.id;
          remove.mutate(id, {
            onSuccess: () => {
              menus.current.delete(id);
            },
            onSettled: () => {
              setDeleting(null);
            },
          });
        }}
      />
    </div>
  );
}
