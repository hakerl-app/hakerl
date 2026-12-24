import type { ProjectInfo } from "@hakerl/shared";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ChartColumnIcon,
  CopyIcon,
  DownloadIcon,
  PrinterIcon,
  FolderInputIcon,
  LayoutTemplateIcon,
  MoreHorizontalIcon,
  NotebookPenIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  SettingsIcon,
  Trash2Icon,
} from "lucide-react";
import { AlertDialog, DropdownMenu } from "radix-ui";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";

import { useUser } from "@/auth/user-context";
import { Button } from "@/components/ui/button";
import { useFavoriteMutation, useFavorites } from "@/filters/queries";
import { MoveToFolderDialog } from "@/folders/move-to-folder-dialog";
import { useFolders } from "@/folders/queries";
import { SaveTemplateDialog } from "@/templates/save-template-dialog";

import { CopyProjectDialog } from "./project-copy";

interface ProjectMenuProps {
  project: ProjectInfo;
  /** Whether the user may change tasks here: the trash and archiving are for editors. */
  canEdit: boolean;
  /** Whether there is a done task to put into the archive. */
  hasDone: boolean;
  /** Puts all done tasks into the archive. */
  onArchiveDone: () => void;
  /** Archives the project itself; pages that cannot show the result leave it out. */
  onArchiveProject?: (() => void) | undefined;
  /**
   * Opens the form for a new column of the board (V27). Only where there is a board and the
   * user may change it; the focus goes into that form, not back to the menu.
   */
  onAddColumn?: (() => void) | undefined;
}

const itemClass =
  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-3 font-medium select-none focus-visible:-outline-offset-2 data-highlighted:bg-muted";

/**
 * The menu of a project, a list or the inbox in the header (U4): the ways to its settings,
 * its archive and its trash, archiving what is done, and for projects and lists copying and
 * archiving (C5). An entry acts on Enter or a click, never on the arrow keys alone.
 */
export function ProjectMenu({
  project,
  canEdit,
  hasDone,
  onArchiveDone,
  onArchiveProject,
  onAddColumn,
}: ProjectMenuProps) {
  const { t } = useTranslation();
  const user = useUser();
  const location = useLocation();
  const [copying, setCopying] = useState(false);
  // "Als Vorlage speichern" (E2): reading the project is enough.
  const [keeping, setKeeping] = useState(false);
  // "In Ordner verschieben" (V63): the folders are the user's own.
  const folders = useFolders();
  const [filing, setFiling] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // True while a form on the page takes the keyboard after the menu closed.
  const handedOn = useRef(false);
  // True between "really archive" and the closing of the question.
  const archiveSent = useRef(false);
  const isInbox = project.kind === "INBOX";
  const mayArchive =
    onArchiveProject !== undefined &&
    !isInbox &&
    project.owner.id === user.id &&
    project.archivedAt === null;
  // Favorites (G6): every project or list in use can be pinned, not the inbox.
  const favorites = useFavorites();
  const favorite = useFavoriteMutation();
  const mayPin = !isInbox && project.archivedAt === null && favorites.data !== undefined;
  const pinned = favorites.data?.projectIds.includes(project.id) ?? false;
  const link = (to: string, icon: ReactNode, label: string) => (
    <DropdownMenu.Item asChild className={itemClass}>
      <Link to={to}>
        {icon}
        {label}
      </Link>
    </DropdownMenu.Item>
  );

  return (
    <>
      {/*
        Not modal: the rest of the page stays what it is for screen readers while the menu is
        open (a modal menu hides it, with its focusable links in it). A click elsewhere or
        the tab key closes the menu.
      */}
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          {/* Three dots without a frame (V20); the name says whose menu it is. */}
          <Button
            ref={trigger}
            type="button"
            variant="icon"
            data-project-menu
            aria-label={t(`projects.menu.label.${project.kind}`)}
          >
            <MoreHorizontalIcon aria-hidden="true" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={6}
            onCloseAutoFocus={(event) => {
              if (!handedOn.current) return;
              handedOn.current = false;
              event.preventDefault();
            }}
            className="z-50 flex max-h-(--radix-dropdown-menu-content-available-height) min-w-56 flex-col overflow-y-auto rounded-lg border bg-card p-1.5 text-foreground shadow-float"
          >
            {onAddColumn ? (
              <>
                <DropdownMenu.Item
                  className={itemClass}
                  onSelect={() => {
                    handedOn.current = true;
                    onAddColumn();
                  }}
                >
                  <PlusIcon aria-hidden="true" className="size-4.5" />
                  {t("board.addColumn")}
                </DropdownMenu.Item>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
              </>
            ) : null}
            {mayPin ? (
              <DropdownMenu.Item
                className={itemClass}
                onSelect={() => {
                  favorite.mutate({ projectId: project.id, pinned: !pinned });
                }}
              >
                {pinned ? (
                  <PinOffIcon aria-hidden="true" className="size-4.5" />
                ) : (
                  <PinIcon aria-hidden="true" className="size-4.5" />
                )}
                {t(pinned ? "favorites.unpin" : "favorites.pin")}
              </DropdownMenu.Item>
            ) : null}
            {project.kind === "PROJECT"
              ? link(
                  `/projects/${project.id}/overview`,
                  <ChartColumnIcon aria-hidden="true" className="size-4.5" />,
                  t("projects.overviewPage.title"),
                )
              : null}
            {isInbox
              ? null
              : link(
                  `/projects/${project.id}/notes`,
                  <NotebookPenIcon aria-hidden="true" className="size-4.5" />,
                  t("notes.heading"),
                )}
            {isInbox
              ? null
              : link(
                  `/projects/${project.id}/settings`,
                  <SettingsIcon aria-hidden="true" className="size-4.5" />,
                  t("projects.menu.settings"),
                )}
            {link(
              `/projects/${project.id}/archive`,
              <ArchiveIcon aria-hidden="true" className="size-4.5" />,
              t("tasks.archive.link"),
            )}
            {canEdit
              ? link(
                  `/projects/${project.id}/trash`,
                  <Trash2Icon aria-hidden="true" className="size-4.5" />,
                  t("tasks.bin.link"),
                )
              : null}
            {canEdit && hasDone ? (
              <DropdownMenu.Item className={itemClass} onSelect={onArchiveDone}>
                <ArchiveRestoreIcon aria-hidden="true" className="size-4.5" />
                {t("tasks.archive.archiveDone")}
              </DropdownMenu.Item>
            ) : null}
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            {/* Printing (B9): the print view of what the page shows, the filter included. */}
            <DropdownMenu.Item asChild className={itemClass}>
              <Link
                to={
                  isInbox ? "/print/views/inbox" : `/print/projects/${project.id}${location.search}`
                }
                state={{ print: true }}
              >
                <PrinterIcon aria-hidden="true" className="size-4.5" />
                {t("print.print")}
              </Link>
            </DropdownMenu.Item>
            {/* Export (F1): plain downloads of what the user can read here. */}
            {(["csv", "json"] as const).map((format) => (
              <DropdownMenu.Item key={format} asChild className={itemClass}>
                <a href={`/api/projects/${project.id}/export?format=${format}`} download>
                  <DownloadIcon aria-hidden="true" className="size-4.5" />
                  {t(`projects.menu.export.${format}`)}
                </a>
              </DropdownMenu.Item>
            ))}
            {isInbox ? null : (
              <>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <DropdownMenu.Item
                  className={itemClass}
                  onSelect={() => {
                    setCopying(true);
                  }}
                >
                  <CopyIcon aria-hidden="true" className="size-4.5" />
                  {t("projects.actions.copy")}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  className={itemClass}
                  onSelect={() => {
                    setKeeping(true);
                  }}
                >
                  <LayoutTemplateIcon aria-hidden="true" className="size-4.5" />
                  {t("templateKit.fromMenu")}
                </DropdownMenu.Item>
                {/* Into one of the user's folders (V63): the way without dragging. */}
                {folders.data && folders.data.length > 0 ? (
                  <DropdownMenu.Item
                    className={itemClass}
                    onSelect={() => {
                      setFiling(true);
                    }}
                  >
                    <FolderInputIcon aria-hidden="true" className="size-4.5" />
                    {t("folders.moveTo")}
                  </DropdownMenu.Item>
                ) : null}
                {mayArchive ? (
                  <DropdownMenu.Item
                    className={itemClass}
                    onSelect={() => {
                      setConfirming(true);
                    }}
                  >
                    <ArchiveIcon aria-hidden="true" className="size-4.5" />
                    {t(
                      project.kind === "LIST"
                        ? "projects.actions.archiveList"
                        : "projects.actions.archive",
                    )}
                  </DropdownMenu.Item>
                ) : null}
              </>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {isInbox ? null : (
        <CopyProjectDialog
          // Built anew when the name changes: the suggestion always carries the current name.
          key={project.name}
          project={project}
          open={copying}
          onOpenChange={setCopying}
          onReturnFocus={() => trigger.current?.focus()}
        />
      )}
      {isInbox ? null : (
        <MoveToFolderDialog
          project={project}
          open={filing}
          onOpenChange={setFiling}
          returnFocus={() => trigger.current}
        />
      )}
      {isInbox ? null : (
        <SaveTemplateDialog
          kind="project"
          sourceId={project.id}
          defaultName={project.name}
          open={keeping}
          onOpenChange={setKeeping}
          returnFocus={() => trigger.current}
        />
      )}

      {/* Archiving asks once more: it takes the project out of everybody's daily work. */}
      <AlertDialog.Root open={confirming} onOpenChange={setConfirming}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
          <AlertDialog.Content
            onCloseAutoFocus={(event) => {
              // After archiving, the notice on the page takes the focus; after "Abbrechen"
              // it goes back to the menu button.
              event.preventDefault();
              if (project.archivedAt === null && !archiveSent.current) trigger.current?.focus();
              archiveSent.current = false;
            }}
            className="fixed top-[20vh] left-1/2 z-50 flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-3 rounded-xl border bg-card p-5 text-foreground"
          >
            <AlertDialog.Title className="font-heading text-lg font-semibold">
              {t("projects.actions.archiveQuestion", { name: project.name })}
            </AlertDialog.Title>
            <AlertDialog.Description className="text-muted-foreground">
              {t("projects.actions.archiveHint")}
            </AlertDialog.Description>
            <div className="flex flex-wrap justify-end gap-2">
              <AlertDialog.Cancel asChild>
                <Button type="button" variant="secondary">
                  {t("common.cancel")}
                </Button>
              </AlertDialog.Cancel>
              <AlertDialog.Action asChild>
                <Button
                  type="button"
                  onClick={() => {
                    archiveSent.current = true;
                    onArchiveProject?.();
                  }}
                >
                  {t("projects.actions.archiveConfirm")}
                </Button>
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </>
  );
}
