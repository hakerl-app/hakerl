import type { FolderInfo, ProjectInfo } from "@hakerl/shared";
import {
  ChartColumnIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FilterIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  HandshakeIcon,
  ListPlusIcon,
  ListTodoIcon,
  LockIcon,
  LogOutIcon,
  type LucideIcon,
  MoreHorizontalIcon,
  PlusIcon,
  SettingsIcon,
  SquareKanbanIcon,
  UserRoundIcon,
} from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { type DragEvent, type ReactNode, type Ref, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, NavLink, useLocation } from "react-router";

import { useAiStatus } from "@/ai/queries";
import { useOffline } from "@/offline/use-offline";
import { useLogout } from "@/auth/auth";
import { useUser } from "@/auth/user-context";
import { Avatar } from "@/components/avatar";
import { LanguageSwitch } from "@/components/language-switch";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { useFavorites, useSavedFilters } from "@/filters/queries";
import { savedFilterPath, showsSavedFilter } from "@/filters/saved-filter-path";
import { errorMessage } from "@/auth/error-message";
import { FolderMenu } from "@/folders/folder-menu";
import { useFolderMutations, useFolders } from "@/folders/queries";
import { useNotify } from "@/layout/shell-context";
import { useOfferUndo } from "@/layout/undo-context";
import { cn } from "@/lib/utils";
import { type ProjectNode, projectTree } from "@/projects/project-tree";
import { useProjects } from "@/projects/queries";
import { useViewCounts } from "@/views/queries";

import { type ViewId, VIEWS } from "./navigation";

interface NavRowProps {
  to: string;
  icon: LucideIcon;
  label: string;
  /** Number of open items; hidden while there is no data. */
  count?: number | undefined;
  /** The number in words for screen readers, e.g. "3 Aufgaben". */
  countLabel?: string | undefined;
  /** A small lock behind the name: a private project or list. The page says it in words. */
  locked?: boolean | undefined;
  /** The colour of a project (C15) for its sign; without one the sign has the colour of the row. */
  color?: string | null | undefined;
  onNavigate?: (() => void) | undefined;
  /**
   * Whether the row is the page shown, when the address alone decides it: a saved filter of a
   * project leads to that project with a query, which NavLink does not look at.
   */
  current?: boolean | undefined;
  /** The id of a project that can be dragged onto a folder with the mouse (V63). */
  dragId?: string | undefined;
}

/**
 * The kind of data a dragged project carries (V63): only the folders of the sidebar take it.
 * The browser's own dragging: no live region on every page, the target is what lies under the
 * pointer, and no click follows a drag.
 */
const DRAG_TYPE = "application/x-hakerl-project";

const USER_ITEM =
  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-3 font-medium select-none focus-visible:-outline-offset-2 data-highlighted:bg-muted data-disabled:text-muted-foreground";

function NavRow({
  to,
  icon: Icon,
  label,
  count,
  countLabel,
  locked,
  color,
  onNavigate,
  current,
  dragId,
}: NavRowProps) {
  return (
    <NavLink
      to={to}
      // With the mouse onto a folder (V63); keyboard and phone use "In Ordner verschieben".
      {...(dragId === undefined
        ? {}
        : {
            onDragStart: (event: DragEvent<HTMLAnchorElement>) => {
              event.dataTransfer.setData(DRAG_TYPE, dragId);
              event.dataTransfer.effectAllowed = "move";
            },
          })}
      {...(onNavigate ? { onClick: onNavigate } : {})}
      {...(current === undefined ? {} : { "aria-current": current ? "page" : "false" })}
      className={({ isActive }) =>
        cn(
          "flex min-h-11 items-center gap-2.5 rounded-md px-2.5 font-medium",
          // The active row differs by weight and aria-current, not by colour alone.
          (current ?? isActive)
            ? "bg-secondary font-semibold text-secondary-foreground"
            : "text-foreground hover:bg-muted",
        )
      }
    >
      <Icon
        aria-hidden="true"
        data-project-color={color ?? undefined}
        className={cn("size-4.5 shrink-0", color && `text-label-${color}-foreground`)}
      />
      <span className="min-w-0 flex-1 name-wrap">{label}</span>
      {locked ? <LockIcon aria-hidden="true" className="size-3.5 shrink-0 opacity-70" /> : null}
      {count === undefined ? null : (
        <span className="text-xs">
          <span aria-hidden="true">{count}</span>
          <span className="sr-only">, {countLabel}</span>
        </span>
      )}
    </NavLink>
  );
}

/**
 * The entries behind the plus next to "Projekte und Listen" (U9, V22): only what creates
 * something. Managing folders and the archived projects are on the page "Projekte und Listen",
 * which the heading leads to.
 */
const PROJECTS_MENU = [
  ["/projects/new", SquareKanbanIcon, "nav.newProject"],
  ["/lists/new", ListPlusIcon, "nav.newList"],
  // The page of the folders, with the keyboard in the field for the name of a new one.
  ["/folders?neu=ordner", FolderPlusIcon, "nav.newFolder"],
] as const;

interface SidebarProps {
  /** Called after a navigation link was activated (closes the drawer on phones). */
  onNavigate?: () => void;
  /** Opens the quick entry for a new task (B3). */
  onNewTask: () => void;
  /** The button "Neue Aufgabe", so that the focus can return to it. */
  newTaskRef?: Ref<HTMLButtonElement>;
  /** Opens "Übergabe" (K16); offered in the menu of the user while the AI is on. */
  onHandover?: () => void;
}

/** Main navigation: logo, primary action, fixed views, projects, settings. */
export function Sidebar({ onNavigate, onNewTask, newTaskRef, onHandover }: SidebarProps) {
  const { t } = useTranslation();
  const counts = useViewCounts();
  /** Counter of a view: its open tasks. Nothing is shown for zero. */
  const countOf = (view: ViewId): number | undefined => {
    // The matrix (B10) has no number: it would cost one more query for every count.
    if (view === "matrix") return undefined;
    const count = counts.data?.[view] ?? 0;
    return count > 0 ? count : undefined;
  };
  const projectsHeadingId = useId();
  const favoritesHeadingId = useId();
  const location = useLocation();
  /** True between following an entry of the plus menu and the closing of that menu. */
  const followed = useRef(false);
  const foldersId = useId();
  const user = useUser();
  const logout = useLogout();
  // What waits to be sent would be lost with the sign-out (H2): asked first.
  const { entries: unsent } = useOffline();
  const [leaving, setLeaving] = useState(false);
  // The menu of the user (K16) is there while the AI is on: "Übergabe" is its entry.
  const ai = useAiStatus().data;
  const menuOffered = onHandover !== undefined && ai !== undefined && ai.blockedBy !== "OFF";
  const projects = useProjects();
  const folders = useFolders();
  const { update: updateFolder } = useFolderMutations();
  const byId = new Map(projects.data?.map((project) => [project.id, project]));
  // Favorites (G6): pinned projects and lists in the order of pinning, then pinned filters.
  // What the user cannot see any more is left out.
  const favorites = useFavorites();
  const savedFilters = useSavedFilters();
  const pinnedProjects = (favorites.data?.projectIds ?? []).flatMap((id) => {
    const project = byId.get(id);
    return project ? [project] : [];
  });
  const pinnedFilters = (savedFilters.data ?? []).filter(
    (saved) => saved.pinned && (saved.projectId === null || saved.projectName !== null),
  );
  const filed = new Set(folders.data?.flatMap((folder) => folder.projectIds));
  // Subprojects (C9) stand under their project; what lies in a folder stands there (B5).
  const tree = projectTree(projects.data ?? [], filed);
  // Dragging a project onto a folder with the mouse (V63); keyboard and phone use "In Ordner
  // verschieben" in the menu of the project.
  const { place } = useFolderMutations();
  const offerUndo = useOfferUndo();
  const notify = useNotify();
  /**
   * The folder a project is shown in: its own, or, without one, that of the project it stands
   * under (C9). A drop there changes nothing.
   */
  const shownIn = (projectId: string): string | null => {
    const own = folders.data?.find((folder) => folder.projectIds.includes(projectId));
    if (own) return own.id;
    const parent = byId.get(projectId)?.parentId;
    return parent && byId.has(parent) ? shownIn(parent) : null;
  };
  /** A project dropped on a folder (V63): into it, unless it is shown there already. */
  const dropOn = (folder: FolderInfo, projectId: string) => {
    const project = byId.get(projectId);
    if (!project || shownIn(project.id) === folder.id) return;
    moveToFolder(project, folder);
  };
  /** Puts a project into a folder; the notice offers the way back to where it was. */
  const moveToFolder = (project: ProjectInfo, folder: FolderInfo) => {
    const before = folders.data?.find((entry) => entry.projectIds.includes(project.id)) ?? null;
    place.mutate(
      { projectId: project.id, folderId: folder.id },
      {
        onSuccess: () => {
          offerUndo({
            text: t("folders.moved", { name: project.name, folder: folder.name }),
            undo: () => place.mutateAsync({ projectId: project.id, folderId: before?.id ?? null }),
          });
        },
        onError: (error) => {
          notify(errorMessage(t, error));
        },
      },
    );
  };
  const projectRow = (node: ProjectNode): ReactNode => (
    <ProjectRow key={node.project.id} node={node} onNavigate={onNavigate} />
  );

  return (
    <nav aria-label={t("nav.main")} className="flex min-h-full flex-col gap-3 p-4">
      {/* In the drawer of the phone the X to close it stands to the right of the switch. */}
      <div className="flex min-h-11 items-center justify-between gap-2 max-md:pr-12">
        <Logo />
        <LanguageSwitch name="sidebar-language" />
      </div>

      <Button ref={newTaskRef} type="button" onClick={onNewTask}>
        <PlusIcon aria-hidden="true" />
        {t("nav.newTask")}
      </Button>

      <ul className="flex flex-col gap-0.5">
        {VIEWS.map((view) => (
          <li key={view.id}>
            <NavRow
              to={view.path}
              icon={view.icon}
              label={t(`nav.${view.id}`)}
              count={countOf(view.id)}
              countLabel={t("nav.count", { count: countOf(view.id) ?? 0 })}
              onNavigate={onNavigate}
            />
          </li>
        ))}
      </ul>

      {pinnedProjects.length + pinnedFilters.length > 0 ? (
        <section aria-labelledby={favoritesHeadingId} className="flex flex-col gap-0.5">
          <h2
            id={favoritesHeadingId}
            className="flex min-h-11 items-center px-2.5 font-sans text-xs font-semibold text-muted-foreground"
          >
            {t("nav.favorites")}
          </h2>
          <ul className="flex flex-col gap-0.5">
            {pinnedProjects.map((project) => (
              <li key={project.id}>
                <NavRow
                  to={`/projects/${project.id}`}
                  icon={project.kind === "LIST" ? ListTodoIcon : SquareKanbanIcon}
                  label={project.name}
                  locked={project.visibility === "PRIVATE"}
                  color={project.color}
                  onNavigate={onNavigate}
                />
              </li>
            ))}
            {pinnedFilters.map((saved) => {
              const to = savedFilterPath(saved);
              return (
                <li key={saved.id}>
                  <NavRow
                    to={to}
                    icon={FilterIcon}
                    label={saved.name}
                    onNavigate={onNavigate}
                    {...(saved.projectId === null
                      ? {}
                      : { current: showsSavedFilter(to, location.pathname, location.search) })}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby={projectsHeadingId} className="flex flex-col gap-0.5">
        {/*
          The heading and, next to it, the plus with everything that adds to or arranges the
          list below (U9): a new project, a new list, the folders, the archive of projects.
        */}
        <div className="flex items-center gap-1 pb-1">
          <h2
            id={projectsHeadingId}
            className="min-w-0 flex-1 font-sans text-xs font-semibold text-muted-foreground"
          >
            {/* The heading leads to the page with all projects and lists (V22). */}
            <Link
              to="/projects"
              className="flex min-h-11 items-center rounded-md px-2.5 hover:text-foreground"
              {...(onNavigate ? { onClick: onNavigate } : {})}
            >
              {t("nav.projects")}
            </Link>
          </h2>
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger asChild>
              <Button type="button" variant="icon" aria-label={t("nav.projectsMenu")}>
                <PlusIcon aria-hidden="true" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                // An entry leads to a page that takes the keyboard itself ("Neuer Ordner": the
                // field for the name). The focus does not go back to the plus then.
                onCloseAutoFocus={(event) => {
                  if (!followed.current) return;
                  followed.current = false;
                  event.preventDefault();
                }}
                // Above the drawer of the phone, which is a dialog.
                className="z-[60] flex min-w-56 flex-col rounded-lg border bg-card p-1.5 text-foreground shadow-float"
              >
                {PROJECTS_MENU.map(([to, Icon, label]) => (
                  <DropdownMenu.Item
                    key={to}
                    asChild
                    className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-3 font-medium select-none focus-visible:-outline-offset-2 data-highlighted:bg-muted"
                  >
                    <Link
                      to={to}
                      onClick={() => {
                        followed.current = true;
                        onNavigate?.();
                      }}
                    >
                      <Icon aria-hidden="true" className="size-4.5" />
                      {t(label)}
                    </Link>
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
        {/* A folder shows the way to a first project itself (V63): then the sentence goes. */}
        {projects.data?.length === 0 && folders.data?.length === 0 ? (
          <p className="px-2.5 pb-1 text-sm text-muted-foreground">{t("nav.projectsEmpty")}</p>
        ) : null}
        <ul className="flex flex-col gap-0.5">
          {/* The user's own folders (B5), each opened or closed, then what lies in no folder. */}
          {folders.data?.map((folder) => {
            const inside = folder.projectIds.flatMap((id) => {
              const node = byId.has(id) ? tree.nodeOf(id) : undefined;
              return node ? [node] : [];
            });
            return (
              <FolderRow
                key={folder.id}
                folder={folder}
                listId={`${foldersId}-${folder.id}`}
                onToggle={(open) => {
                  updateFolder.mutate({ id: folder.id, changes: { collapsed: open } });
                }}
                onNavigate={onNavigate}
                onDrop={(projectId) => {
                  dropOn(folder, projectId);
                }}
              >
                {inside.map(projectRow)}
              </FolderRow>
            );
          })}
          {tree.roots.map(projectRow)}
        </ul>
      </section>

      <div className="mt-auto flex flex-col gap-0.5">
        <NavRow
          to="/reports"
          icon={ChartColumnIcon}
          label={t("nav.reports")}
          onNavigate={onNavigate}
        />
        <NavRow
          to="/settings"
          icon={SettingsIcon}
          label={t("nav.settings")}
          onNavigate={onNavigate}
        />
        {/*
          The signed-in user (V57): the name opens a menu with the profile, the settings, the
          handover (while the AI can be used) and, below a line, the way out. Closed, the menu
          gives the keyboard back to the name.
        */}
        <DropdownMenu.Root modal={false}>
          <DropdownMenu.Trigger asChild>
            {/* Named by its content: "Menü von Anna Kern", of which the name is in sight. */}
            <button
              type="button"
              className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 text-left hover:bg-muted aria-expanded:bg-muted"
            >
              <Avatar decorative name={user.name} initials={user.initials} />
              <span aria-hidden="true" className="min-w-0 flex-1 name-wrap font-medium">
                {user.name}
              </span>
              <span className="sr-only">{t("nav.userMenu", { name: user.name })}</span>
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              align="start"
              side="top"
              sideOffset={4}
              // Above the drawer of the phone, which is a dialog.
              className="z-[60] flex min-w-56 flex-col rounded-lg border bg-card p-1.5 text-foreground shadow-float"
            >
              <DropdownMenu.Item asChild className={USER_ITEM}>
                <Link to="/settings/profile" onClick={onNavigate}>
                  <UserRoundIcon aria-hidden="true" className="size-4.5" />
                  {t("nav.profile")}
                </Link>
              </DropdownMenu.Item>
              <DropdownMenu.Item asChild className={USER_ITEM}>
                <Link to="/settings" onClick={onNavigate}>
                  <SettingsIcon aria-hidden="true" className="size-4.5" />
                  {t("nav.settings")}
                </Link>
              </DropdownMenu.Item>
              {menuOffered ? (
                <DropdownMenu.Item
                  className={USER_ITEM}
                  onSelect={() => {
                    onHandover();
                  }}
                >
                  <HandshakeIcon aria-hidden="true" className="size-4.5" />
                  {t("handover.fromMenu")}
                </DropdownMenu.Item>
              ) : null}
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.Item
                className={USER_ITEM}
                disabled={logout.isPending}
                onSelect={() => {
                  if (unsent.length > 0) setLeaving(true);
                  else logout.mutate();
                }}
              >
                <LogOutIcon aria-hidden="true" className="size-4.5" />
                {t("nav.logout")}
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title={t("offline.leave.title")}
        text={t("offline.leave.text", { count: unsent.length })}
        confirmLabel={t("offline.leave.confirm")}
        pending={logout.isPending}
        onConfirm={() => {
          logout.mutate();
        }}
      />
    </nav>
  );
}

/** A project or list in the sidebar, with its subprojects (C9); dragged onto a folder (V63). */
function ProjectRow({
  node,
  onNavigate,
}: {
  node: ProjectNode;
  onNavigate?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  return (
    <li>
      <NavRow
        to={`/projects/${node.project.id}`}
        icon={node.project.kind === "LIST" ? ListTodoIcon : SquareKanbanIcon}
        label={node.project.name}
        locked={node.project.visibility === "PRIVATE"}
        color={node.project.color}
        onNavigate={onNavigate}
        dragId={node.project.id}
      />
      {node.children.length > 0 ? (
        <ul
          aria-label={t("nav.subprojects", { name: node.project.name })}
          className="ml-4 flex flex-col gap-0.5 border-l pl-1.5"
        >
          {node.children.map((child) => (
            <ProjectRow key={child.project.id} node={child} onNavigate={onNavigate} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * A folder of the user (B5) in the sidebar: opened and closed by its name, with its menu "…"
 * (V63) and what lies in it. A project dropped on it goes into it. Empty, it says how to fill it.
 */
function FolderRow({
  folder,
  listId,
  onToggle,
  onNavigate,
  onDrop,
  children,
}: {
  folder: FolderInfo;
  listId: string;
  /** Called with true to close the folder, false to open it. */
  onToggle: (open: boolean) => void;
  onNavigate?: (() => void) | undefined;
  /** A project dragged onto the folder with the mouse (V63). */
  onDrop: (projectId: string) => void;
  children: ReactNode[];
}) {
  const { t } = useTranslation();
  // A project under the pointer: the folder shows it takes it.
  const [isOver, setOver] = useState(false);
  const open = !folder.collapsed;
  return (
    <li>
      <div
        data-folder-row
        className={cn(
          "group flex items-center gap-0.5 rounded-md",
          isOver && "bg-well outline-2 -outline-offset-2 outline-primary",
        )}
      >
        {/* The name of the folder takes a project dropped on it. */}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={t("nav.folderOpen", { name: folder.name })}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 text-left font-medium hover:bg-muted"
          onClick={() => {
            onToggle(open);
          }}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setOver(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
          }}
          onDrop={(event) => {
            setOver(false);
            const projectId = event.dataTransfer.getData(DRAG_TYPE);
            if (!projectId) return;
            event.preventDefault();
            onDrop(projectId);
          }}
        >
          {open ? (
            <FolderOpenIcon aria-hidden="true" className="size-4.5 shrink-0" />
          ) : (
            <FolderIcon aria-hidden="true" className="size-4.5 shrink-0" />
          )}
          {/* The menu "…" takes room beside it: a long name takes two lines (V65). */}
          <span className="min-w-0 flex-1 name-wrap" title={folder.name}>
            {folder.name}
          </span>
          {open ? (
            <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0" />
          ) : (
            <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0" />
          )}
        </button>
        <FolderMenu
          folder={folder}
          onNavigate={onNavigate}
          trigger={
            <Button
              type="button"
              variant="icon"
              aria-label={t("folders.menuOf", { name: folder.name })}
              // Under the mouse and with the focus in the row; always where nothing hovers.
              className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 max-md:opacity-100 [@media(hover:none)]:opacity-100"
            >
              <MoreHorizontalIcon aria-hidden="true" />
            </Button>
          }
        />
      </div>
      <ul id={listId} hidden={!open} className="ml-4 flex flex-col gap-0.5 border-l pl-1.5">
        {children.length === 0 ? (
          // Empty: the way to fill it, the same menu as "…" (V63).
          <li>
            <FolderMenu
              folder={folder}
              onNavigate={onNavigate}
              trigger={
                <Button
                  type="button"
                  variant="plain"
                  tone="quiet"
                  className="px-2.5"
                  // Every empty folder has one: the name says which.
                  aria-label={t("folders.createHereIn", { name: folder.name })}
                >
                  <PlusIcon aria-hidden="true" />
                  {t("folders.createHere")}
                </Button>
              }
            />
          </li>
        ) : (
          children
        )}
      </ul>
    </li>
  );
}
