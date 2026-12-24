import { SEARCH_MIN_LENGTH } from "@hakerl/shared";
import {
  ArrowRightIcon,
  CircleCheckIcon,
  FilterIcon,
  ListTodoIcon,
  MoonIcon,
  NotebookPenIcon,
  PlusIcon,
  PrinterIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
  SquareKanbanIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { Dialog as Primitive } from "radix-ui";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";

import { useUpdateProfile } from "@/auth/auth";
import { useUser } from "@/auth/user-context";
import { VIEWS } from "@/layout/navigation";
import { useOpenCapture, useOpenQuickAdd } from "@/layout/shell-context";
import { useAiStatus } from "@/ai/queries";
import { Button } from "@/components/ui/button";
import { useFavorites, useSavedFilters } from "@/filters/queries";
import { savedFilterPath } from "@/filters/saved-filter-path";
import { giveFocus } from "@/lib/give-focus";
import { cn } from "@/lib/utils";
import { parentOf } from "@/projects/project-tree";
import { useProjects } from "@/projects/queries";
import { useTaskLinkState } from "@/tasks/task-location";
import { useTheme } from "@/theme/theme-context";

import { useSearch } from "./queries";
import { printPathOf } from "@/print/print-path";

/** How many tasks and how many projects the palette shows at most; the search page has all. */
const SHOWN = 5;
/** The pause in typing after which the server is asked. */
const PAUSE = 150;

interface Entry {
  id: string;
  label: string;
  /** Said after the label, e.g. the project of a task. */
  detail?: string;
  /** The key that does the same without the palette, e.g. "N". */
  shortcut?: string;
  icon: LucideIcon;
  run: () => void;
  /**
   * Where the keyboard goes afterwards: to the content of the page that opens ("main", the
   * default), back to where it was ("back", a switch), or where the entry puts it itself
   * ("own": a task panel, "Neue Aufgabe").
   */
  focus?: "main" | "back" | "own";
}

interface Group {
  id: string;
  title: string;
  entries: Entry[];
}

const matches = (label: string, text: string) =>
  label.toLocaleLowerCase("de").includes(text.toLocaleLowerCase("de"));

/**
 * The command search (V51, G3): one field, below it what was found, in groups: tasks, projects
 * and lists, commands. The arrow keys choose, Enter opens, Escape closes. It shows only what
 * the user may see: tasks come from the search of the server (G1), projects from the user's
 * own list. The last entry, "Alle Treffer anzeigen", opens the search page (V24).
 */
export function CommandPalette({ start, onClose }: { start: string; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const openQuickAdd = useOpenQuickAdd();
  const openCapture = useOpenCapture();
  const ai = useAiStatus();
  const taskState = useTaskLinkState();
  const { theme, setTheme } = useTheme();
  const updateProfile = useUpdateProfile();
  const user = useUser();
  const projects = useProjects();
  const favorites = useFavorites();
  const savedFilters = useSavedFilters();
  const [text, setText] = useState(start);
  // The server is asked after a short pause in typing, not for every key.
  const [query, setQuery] = useState(start.trim());
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(text.trim());
    }, PAUSE);
    return () => {
      window.clearTimeout(timer);
    };
  }, [text]);
  const search = useSearch(query);
  const [active, setActive] = useState(0);
  const listId = useId();
  const optionId = (index: number) => `${listId}-${index}`;
  // Whether an entry was chosen: then the place it leads to takes the focus. Otherwise the
  // focus goes back to where it was when the palette opened, once it is gone.
  const chosen = useRef(false);
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  useEffect(
    () => () => {
      if (chosen.current) return;
      window.setTimeout(() => {
        if (opener?.isConnected) opener.focus();
      }, 0);
    },
    [opener],
  );

  const wanted = text.trim();
  const run = (entry: Entry) => {
    const focus = entry.focus ?? "main";
    chosen.current = focus !== "back";
    onClose();
    entry.run();
    // The page that opens has no focus of its own: the keyboard starts at its content.
    if (focus === "main") {
      window.setTimeout(() => {
        giveFocus(document.getElementById("main"));
      }, 0);
    }
  };

  const toggleMode = () => {
    const dark =
      theme.mode === "dark" ||
      (theme.mode === "system" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    const next = { ...theme, mode: dark ? ("light" as const) : ("dark" as const) };
    setTheme(next);
    updateProfile.mutate({ theme: next });
  };
  const printPath = printPathOf(location.pathname, location.search);
  const commands: Entry[] = [
    {
      id: "new-task",
      label: t("search.palette.commands.newTask"),
      // Shown only while keys of one letter work (W5).
      ...(user.singleKeyShortcuts ? { shortcut: "N" } : {}),
      icon: PlusIcon,
      run: openQuickAdd,
      focus: "own",
    },
    // K12, K13: while the AI is on for the installation.
    ...(ai.data !== undefined && ai.data.blockedBy !== "OFF"
      ? [
          {
            id: "capture",
            label: t("capture.open"),
            icon: SparklesIcon,
            run: () => {
              openCapture();
            },
            focus: "own" as const,
          },
        ]
      : []),
    ...VIEWS.map((view) => ({
      id: `go-${view.id}`,
      label: t("search.palette.commands.goTo", { place: t(`pages.${view.id}.title`) }),
      icon: view.icon,
      run: () => void navigate(view.path),
    })),
    {
      id: "go-projects",
      label: t("search.palette.commands.goProjects"),
      icon: SquareKanbanIcon,
      run: () => void navigate("/projects"),
    },
    {
      id: "go-filters",
      label: t("search.palette.goFilters"),
      icon: FilterIcon,
      run: () => void navigate("/filters"),
    },
    {
      id: "go-settings",
      label: t("search.palette.commands.goSettings"),
      icon: SettingsIcon,
      run: () => void navigate("/settings"),
    },
    // Printing (B9): only on a page that has a print view.
    ...(printPath
      ? [
          {
            id: "print",
            label: t("print.command"),
            icon: PrinterIcon,
            run: () => void navigate(printPath, { state: { print: true } }),
          },
        ]
      : []),
    {
      id: "mode",
      label: t("search.palette.commands.mode"),
      icon: MoonIcon,
      run: toggleMode,
      focus: "back",
    },
  ];

  const searched = wanted.length >= SEARCH_MIN_LENGTH && query === wanted ? search.data : undefined;
  const groups: Group[] = [
    {
      id: "tasks",
      title: t("search.palette.tasks"),
      entries: (searched?.tasks ?? []).slice(0, SHOWN).map(({ task }) => ({
        id: `task-${task.id}`,
        label: task.title,
        detail: task.projectName,
        icon: CircleCheckIcon,
        run: () => void navigate(`/tasks/${task.id}`, { state: taskState }),
        focus: "own" as const,
      })),
    },
    {
      id: "notes",
      title: t("search.palette.notes"),
      entries: (searched?.notes ?? []).slice(0, SHOWN).map((note) => ({
        id: `note-${note.id}`,
        label: note.title,
        detail: note.projectName,
        icon: NotebookPenIcon,
        run: () => void navigate(`/projects/${note.projectId}/notes/${note.id}`),
      })),
    },
    {
      id: "projects",
      title: t("search.palette.projects"),
      entries: wanted
        ? (projects.data ?? [])
            .filter((project) => matches(project.name, wanted))
            .slice(0, SHOWN)
            .map((project) => ({
              id: `project-${project.id}`,
              label: project.name,
              // A subproject says where it lies (C9), as it does below its title.
              detail: [
                t(`projects.kind.${project.kind}`),
                ...(parentOf(projects.data, project)
                  ? [t("projects.inParent", { name: parentOf(projects.data, project)?.name ?? "" })]
                  : []),
              ].join(" · "),
              icon: project.kind === "LIST" ? ListTodoIcon : SquareKanbanIcon,
              run: () => void navigate(`/projects/${project.id}`),
            }))
        : [],
    },
    {
      // Favorites and saved filters (G6, B7): without text the pinned ones, with text
      // every saved filter whose name fits.
      id: "filters",
      title: t("search.palette.filters"),
      entries: [
        ...(wanted
          ? []
          : (favorites.data?.projectIds ?? []).flatMap((id) => {
              const project = projects.data?.find((entry) => entry.id === id);
              return project
                ? [
                    {
                      id: `favorite-${project.id}`,
                      label: project.name,
                      detail: t("nav.favorites"),
                      icon: project.kind === "LIST" ? ListTodoIcon : SquareKanbanIcon,
                      run: () => void navigate(`/projects/${project.id}`),
                    },
                  ]
                : [];
            })),
        ...(savedFilters.data ?? [])
          .filter((saved) => saved.projectId === null || saved.projectName !== null)
          .filter((saved) => (wanted ? matches(saved.name, wanted) : saved.pinned))
          .map((saved) => ({
            id: `filter-${saved.id}`,
            label: saved.name,
            detail: saved.projectName ?? t("savedFilters.everywhere"),
            icon: FilterIcon,
            run: () => void navigate(savedFilterPath(saved)),
          })),
      ].slice(0, SHOWN),
    },
    {
      id: "commands",
      title: t("search.palette.commandsHeading"),
      entries: wanted ? commands.filter((entry) => matches(entry.label, wanted)) : commands,
    },
    {
      id: "all",
      title: t("search.palette.allHeading"),
      entries:
        wanted.length >= SEARCH_MIN_LENGTH
          ? [
              {
                id: "all",
                label: t("search.palette.all"),
                icon: ArrowRightIcon,
                run: () => void navigate(`/search?q=${encodeURIComponent(wanted)}`),
              },
            ]
          : [],
    },
  ].filter((group) => group.entries.length > 0);
  const entries = groups.flatMap((group) => group.entries);
  const current = Math.min(active, Math.max(entries.length - 1, 0));
  const waiting = wanted.length >= SEARCH_MIN_LENGTH && (query !== wanted || search.isPending);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (entries.length === 0) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      setActive((current + step + entries.length) % entries.length);
    } else if (event.key === "Home" && event.ctrlKey) {
      event.preventDefault();
      setActive(0);
    } else if (event.key === "End" && event.ctrlKey) {
      event.preventDefault();
      setActive(entries.length - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const entry = entries[current];
      if (entry) run(entry);
    }
  };
  // The chosen entry stays in sight while the arrows walk through a long list.
  useEffect(() => {
    const option = document.getElementById(optionId(current));
    if (option && typeof option.scrollIntoView === "function") {
      option.scrollIntoView({ block: "nearest" });
    }
  });

  let index = -1;
  return (
    <Primitive.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Primitive.Portal>
        <Primitive.Overlay className="fixed inset-0 z-[60] bg-scrim data-[state=open]:animate-in data-[state=open]:fade-in" />
        <Primitive.Content
          data-own-escape
          data-command-palette
          aria-describedby={undefined}
          // The focus is put back by the palette itself, see above.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
          }}
          className={cn(
            "fixed z-[61] flex flex-col overflow-hidden bg-card text-foreground shadow-float",
            "max-md:inset-x-2 max-md:top-[calc(0.5rem+var(--inset-top))] max-md:max-h-[80dvh] max-md:rounded-xl",
            "md:top-[12vh] md:left-1/2 md:max-h-[70vh] md:w-140 md:-translate-x-1/2 md:rounded-xl",
            "data-[state=open]:animate-in data-[state=open]:fade-in data-[state=open]:duration-(--dur-open) md:data-[state=open]:zoom-in-95",
          )}
        >
          <Primitive.Title className="sr-only">{t("search.palette.title")}</Primitive.Title>
          <div className="flex items-center gap-2 border-b pr-2.5 pl-4">
            <SearchIcon aria-hidden="true" className="size-4.5 shrink-0 text-muted-foreground" />
            <input
              type="text"
              role="combobox"
              aria-label={t("search.palette.field")}
              aria-expanded={entries.length > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={entries.length > 0 ? optionId(current) : undefined}
              placeholder={t("search.palette.placeholder")}
              autoComplete="off"
              spellCheck={false}
              maxLength={100}
              // The field is the whole width of the window: no frame of its own.
              className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
            />
            <Primitive.Close asChild>
              <Button type="button" variant="icon" aria-label={t("common.close")}>
                <XIcon aria-hidden="true" />
              </Button>
            </Primitive.Close>
          </div>
          <div
            id={listId}
            role="listbox"
            aria-label={t("search.palette.results")}
            className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2"
          >
            {groups.map((group) => (
              <div key={group.id} role="group" aria-labelledby={`${listId}-${group.id}`}>
                <div
                  id={`${listId}-${group.id}`}
                  role="presentation"
                  className={cn(
                    "px-2 pt-1 pb-1 text-xs font-semibold text-muted-foreground",
                    group.id === "all" && "sr-only",
                  )}
                >
                  {group.title}
                </div>
                {group.entries.map((entry) => {
                  index += 1;
                  const mine = index;
                  const Icon = entry.icon;
                  return (
                    // The field keeps the focus; the entry under it is the active one.
                    // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- the keys belong to the field (aria-activedescendant)
                    <div
                      key={entry.id}
                      id={optionId(mine)}
                      role="option"
                      aria-selected={mine === current}
                      tabIndex={-1}
                      className={cn(
                        "flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 text-left",
                        // Where the keyboard stands: a frame, not only a surface (W4).
                        mine === current &&
                          "bg-well outline-2 -outline-offset-2 outline-(--accent)",
                      )}
                      onPointerMove={() => {
                        if (mine !== current) setActive(mine);
                      }}
                      onClick={() => {
                        run(entry);
                      }}
                    >
                      <Icon
                        aria-hidden="true"
                        className="size-4.5 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0 flex-1 name-wrap font-medium">{entry.label}</span>
                      {entry.detail ? (
                        <span className="max-w-[40%] shrink-0 truncate text-sm text-muted-foreground">
                          {entry.detail}
                        </span>
                      ) : null}
                      {entry.shortcut ? (
                        <kbd className="grid h-5 min-w-5 place-items-center rounded-sm bg-card px-1.25 font-sans text-2xs font-semibold text-muted-foreground inset-ring inset-ring-border">
                          {entry.shortcut}
                        </kbd>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ))}
            {entries.length === 0 && !waiting ? (
              <p className="px-2 py-3 text-muted-foreground">
                {t("search.palette.nothing", { query: wanted })}
              </p>
            ) : null}
          </div>
          <p aria-live="polite" className="border-t px-4 py-2 text-xs text-muted-foreground">
            {waiting ? t("common.loading") : t("search.palette.keys")}
          </p>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
