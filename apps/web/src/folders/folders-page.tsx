import type { FolderInfo, ProjectInfo } from "@hakerl/shared";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  FolderIcon,
  ListPlusIcon,
  PlusIcon,
  SquareKanbanIcon,
  Trash2Icon,
} from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { InlineName } from "@/components/inline-name";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog, FormDialog } from "@/components/ui/dialog";
import { RowMenu } from "@/components/ui/menu";
import { Popup } from "@/components/ui/popup";
import { useFieldErrors } from "@/lib/use-field-errors";
import { useProjects } from "@/projects/queries";
import { Group, GroupRow, PageHead } from "@/routes/settings/section";

import { newInFolder } from "./folder-paths";
import { useFolderMutations, useFolders } from "./queries";
import { ProjectKindIcon } from "@/projects/project-kind-icon";

type Mutations = ReturnType<typeof useFolderMutations>;

/** What lies in a folder: the number in the row, and behind it every project and list to tick. */
function Entries({
  folder,
  folders,
  projects,
  put,
}: {
  folder: FolderInfo;
  /** All folders: an entry of another folder says where it lies now. */
  folders: readonly FolderInfo[];
  /** All projects and lists the user sees: what can be put into the folder. */
  projects: readonly ProjectInfo[];
  put: Mutations["place"];
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const inside = new Set(folder.projectIds);
  const folderOf = (projectId: string) =>
    folders.find((other) => other.id !== folder.id && other.projectIds.includes(projectId));
  return (
    // What lies in the folder is chosen right here (U10).
    <Popup
      open={open}
      onOpenChange={setOpen}
      label={t("folders.entriesLegend", { name: folder.name })}
      align="end"
      className="max-h-96 md:w-80"
      trigger={
        <Button
          type="button"
          variant="plain"
          tone="quiet"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={t("folders.entriesOf", {
            name: folder.name,
            count: folder.projectIds.length,
          })}
        >
          {t("folders.entries", { count: folder.projectIds.length })}
          <ChevronDownIcon aria-hidden="true" />
        </Button>
      }
    >
      <fieldset className="flex flex-col">
        <legend className="sr-only">{t("folders.entriesLegend", { name: folder.name })}</legend>
        {/* What to do, also while the folder or the whole list is empty (V63). */}
        <p className="px-2 py-1.5 text-sm text-muted-foreground">
          {t(projects.length === 0 ? "folders.noProjectsHint" : "folders.emptyHint")}
        </p>
        {projects.map((project) => {
          const elsewhere = folderOf(project.id);
          return (
            <label
              key={project.id}
              className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1 hover:bg-well"
            >
              <Checkbox
                checked={inside.has(project.id)}
                onChange={(event) => {
                  // Ticked at once (V63); the server follows. Several boxes in a row are
                  // fine: the last answer brings the state of the server.
                  put.mutate({
                    projectId: project.id,
                    folderId: event.target.checked ? folder.id : null,
                  });
                }}
              />
              <ProjectKindIcon project={project} className="size-4.5 text-muted-foreground" />
              <span className="min-w-0 break-words">
                {project.name}
                <span className="text-sm text-muted-foreground">
                  {" · "}
                  {t(`projects.kind.${project.kind}`)}
                  {elsewhere ? ` · ${t("folders.inFolder", { name: elsewhere.name })}` : ""}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>
      <div className="flex flex-wrap gap-x-1 border-t pt-1.5">
        <Button asChild variant="plain" tone="quiet">
          <Link to={newInFolder("project", folder.id)}>
            <SquareKanbanIcon aria-hidden="true" />
            {t("folders.newProjectHere")}
          </Link>
        </Button>
        <Button asChild variant="plain" tone="quiet">
          <Link to={newInFolder("list", folder.id)}>
            <ListPlusIcon aria-hidden="true" />
            {t("folders.newListHere")}
          </Link>
        </Button>
      </div>
    </Popup>
  );
}

/**
 * The user's own folders (B5). The list comes first (V12): a folder is created in a dialog
 * and renamed right in its row; what lies in it is chosen in a popup at the row; moving it
 * up or down and deleting it stand in the menu of the row.
 */
export function FoldersPage() {
  const { t } = useTranslation();
  const folders = useFolders();
  const projects = useProjects();
  const mutations = useFolderMutations();
  const { update, remove, place: put } = mutations;
  // Names change in their row; how that went is said there (V11), not above the page.
  const { update: rename } = useFolderMutations();
  // "Neuer Ordner" in the menu leads here with the dialog open (V22).
  const [params, setParams] = useSearchParams();
  const creating = params.has("neu");
  const setCreating = (open: boolean) => {
    const next = new URLSearchParams(params);
    if (open) next.set("neu", "");
    else next.delete("neu");
    setParams(next, { replace: true });
  };
  const [deleting, setDeleting] = useState<FolderInfo | null>(null);
  // The menu the question was opened from: the focus goes back there on "Abbrechen".
  const menus = useRef(new Map<string, HTMLButtonElement>());
  const askedFrom = useRef<string | null>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const failure = folders.error ?? update.error ?? remove.error ?? put.error;
  const count = folders.data?.length ?? 0;
  const open = () => {
    setCreating(true);
  };

  return (
    <div className="flex max-w-160 flex-col gap-4">
      <PageHead
        title={t("folders.heading")}
        hint={t("folders.hint")}
        action={
          <Button ref={createButton} type="button" onClick={open}>
            <PlusIcon aria-hidden="true" />
            {t("folders.create")}
          </Button>
        }
      />
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {folders.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {folders.data?.length === 0 ? (
        <EmptyState
          icon={FolderIcon}
          level={3}
          title={t("empty.folders.title")}
          text={t("empty.folders.text")}
          action={
            <Button type="button" variant="secondary" onClick={open}>
              <PlusIcon aria-hidden="true" />
              {t("empty.newFolder")}
            </Button>
          }
        />
      ) : null}
      {folders.data && folders.data.length > 0 ? (
        <Group as="ul" label={t("folders.title")}>
          {folders.data.map((folder, place) => (
            <GroupRow as="li" key={folder.id} className="min-h-13">
              <div className="flex min-w-0 flex-1 basis-40 items-center gap-2.5">
                <FolderIcon
                  aria-hidden="true"
                  className="size-4.5 shrink-0 text-muted-foreground"
                />
                <InlineName
                  value={folder.name}
                  maxLength={60}
                  label={t("settings.renameLabel", { name: folder.name })}
                  fieldLabel={t("folders.nameOf", { name: folder.name })}
                  onSave={(name) => rename.mutateAsync({ id: folder.id, changes: { name } })}
                />
              </div>
              <div className="ml-auto flex items-center gap-1">
                <Entries
                  folder={folder}
                  folders={folders.data}
                  projects={projects.data ?? []}
                  put={put}
                />
                <RowMenu
                  ref={(button) => {
                    if (button) menus.current.set(folder.id, button);
                    else menus.current.delete(folder.id);
                  }}
                  label={t("settings.menuOf", { name: folder.name })}
                  entries={[
                    {
                      label: t("folders.up"),
                      icon: ArrowUpIcon,
                      disabled: update.isPending || place === 0,
                      onSelect: () => {
                        update.mutate({ id: folder.id, changes: { position: place - 1 } });
                      },
                    },
                    {
                      label: t("folders.down"),
                      icon: ArrowDownIcon,
                      disabled: update.isPending || place === count - 1,
                      onSelect: () => {
                        update.mutate({ id: folder.id, changes: { position: place + 1 } });
                      },
                    },
                    {
                      label: t("common.delete"),
                      icon: Trash2Icon,
                      danger: true,
                      handsOn: true,
                      onSelect: () => {
                        askedFrom.current = folder.id;
                        setDeleting(folder);
                      },
                    },
                  ]}
                />
              </div>
            </GroupRow>
          ))}
        </Group>
      ) : null}
      <CreateFolderDialog
        open={creating}
        onOpenChange={setCreating}
        create={mutations.create}
        returnFocus={() => createButton.current}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (!next) setDeleting(null);
        }}
        title={t("folders.deleteTitle", { name: deleting?.name ?? "" })}
        text={t("folders.deleteText")}
        confirmLabel={t("common.delete")}
        pending={remove.isPending}
        // The row is gone after deleting: the focus goes to the button for a new folder.
        returnFocus={() => menus.current.get(askedFrom.current ?? "") ?? createButton.current}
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

/** The dialog for a new folder: its name. */
function CreateFolderDialog({
  open,
  onOpenChange,
  create,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  create: Mutations["create"];
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  // The main button is never switched off in advance: a click says at the field what is missing.
  const { form, errors, check, clear } = useFieldErrors<"name">();
  const change = (next: boolean) => {
    if (!next) {
      // The next opening starts fresh.
      setName("");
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
      title={t("folders.create")}
      submitLabel={t("folders.create")}
      pending={create.isPending}
      error={create.error ? errorMessage(t, create.error) : null}
      returnFocus={returnFocus}
      onSubmit={() => {
        const wanted = name.trim();
        if (!check({ name: !wanted && t("validation.name") })) return;
        create.mutate(wanted, {
          onSuccess: () => {
            change(false);
          },
        });
      }}
    >
      <FormField
        label={t("folders.newName")}
        name="new-folder-name"
        autoComplete="off"
        placeholder={t("folders.newPlaceholder")}
        required
        maxLength={60}
        error={errors.name}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          clear("name");
        }}
      />
    </FormDialog>
  );
}
