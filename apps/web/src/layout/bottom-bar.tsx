import {
  CalendarIcon,
  ClipboardListIcon,
  type LucideIcon,
  SquareKanbanIcon,
  SunIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";

import { cn } from "@/lib/utils";
import { useInbox } from "@/projects/queries";

interface Entry {
  to: string;
  icon: LucideIcon;
  label: "nav.myDay" | "nav.inboxShort" | "nav.projectsShort" | "nav.planned";
  /**
   * Whether the page at this path belongs to the entry.
   * @param inbox the address of the user's inbox as a project, e.g. "/projects/<id>"
   */
  holds: (path: string, inbox: string | null) => boolean;
}

/** True for the pages of the inbox that have the address of a project: archive and trash. */
const ofInbox = (path: string, inbox: string | null) =>
  inbox !== null && (path === inbox || path.startsWith(`${inbox}/`));

/** The four places of the bar (design draft), in display order. */
const ENTRIES: readonly Entry[] = [
  { to: "/my-day", icon: SunIcon, label: "nav.myDay", holds: (path) => path === "/my-day" },
  {
    to: "/inbox",
    icon: ClipboardListIcon,
    label: "nav.inboxShort",
    holds: (path, inbox) => path === "/inbox" || ofInbox(path, inbox),
  },
  {
    to: "/projects",
    icon: SquareKanbanIcon,
    label: "nav.projectsShort",
    // Everything about projects and lists: the overview, a project, its pages, the folders.
    // Not the archive and the trash of the inbox, whose addresses look the same.
    holds: (path, inbox) =>
      !ofInbox(path, inbox) &&
      (path === "/projects" ||
        path.startsWith("/projects/") ||
        path === "/lists/new" ||
        path === "/folders"),
  },
  {
    to: "/planned",
    icon: CalendarIcon,
    label: "nav.planned",
    holds: (path) => path === "/planned",
  },
];

/**
 * The bar at the bottom of the phone (H1): the four places used most, one tap away. It stands
 * below the part of the window that scrolls (see Layout), so it stays at the lower edge and
 * covers nothing. Everything else is in the menu behind the button in the header. From 768px
 * the sidebar takes its place.
 */
export function BottomBar() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const inbox = useInbox();
  const inboxPath = inbox.data ? `/projects/${inbox.data.id}` : null;
  return (
    <nav
      aria-label={t("nav.bottom")}
      className="grid shrink-0 grid-cols-4 border-t bg-card pr-(--inset-right) pb-[max(0px,var(--inset-bottom)-0.5rem)] pl-(--inset-left) md:hidden print:hidden"
    >
      {ENTRIES.map(({ to, icon: Icon, label, holds }) => {
        const active = holds(pathname, inboxPath);
        return (
          <Link
            key={to}
            to={to}
            {...(active ? { "aria-current": "page" as const } : {})}
            className={cn(
              "relative flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 px-1 text-2xs",
              // The place one is at: bolder, with a line above it, and aria-current; never the
              // colour alone.
              active
                ? "font-semibold text-secondary-foreground"
                : "font-medium text-muted-foreground",
            )}
          >
            {active ? (
              <span
                aria-hidden="true"
                className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-primary"
              />
            ) : null}
            <Icon aria-hidden="true" className="size-5.5 shrink-0" />
            <span className="max-w-full truncate">{t(label)}</span>
          </Link>
        );
      })}
    </nav>
  );
}
