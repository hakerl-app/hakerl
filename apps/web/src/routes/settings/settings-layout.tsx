import {
  BellIcon,
  BuildingIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  DownloadIcon,
  FolderIcon,
  KeyRoundIcon,
  LayoutTemplateIcon,
  PaletteIcon,
  ScrollTextIcon,
  ServerIcon,
  ShieldIcon,
  SparklesIcon,
  TagIcon,
  UserCogIcon,
  UserIcon,
  UsersIcon,
  WebhookIcon,
  type LucideIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, NavLink, Outlet, useLocation, useMatch } from "react-router";

import { useUser } from "@/auth/user-context";
import { Button } from "@/components/ui/button";
import { usePageTitle } from "@/layout/page-title";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";
import { NotFoundPage } from "@/routes/not-found";
import { useUpdateInfo } from "@/system/update-queries";

import { Badge } from "./section";
import { useWebhookStatus } from "./webhook-status";

/**
 * Sections of the settings page (spec section 8): appearance, profile, notifications,
 * security and the export for everybody; users, teams, customers, labels, the AI and the system
 * for admins only.
 */
const SETTINGS_SECTIONS = [
  { path: "appearance", title: "settings.appearance.title", icon: PaletteIcon, adminOnly: false },
  { path: "work", title: "settings.work.title", icon: ClockIcon, adminOnly: false },
  {
    path: "templates",
    title: "settings.templates.title",
    icon: LayoutTemplateIcon,
    adminOnly: false,
  },
  { path: "profile", title: "settings.profile.title", icon: UserIcon, adminOnly: false },
  {
    path: "notifications",
    title: "settings.notifications.title",
    icon: BellIcon,
    adminOnly: false,
  },
  { path: "security", title: "settings.security.title", icon: ShieldIcon, adminOnly: false },
  { path: "export", title: "settings.export.title", icon: DownloadIcon, adminOnly: false },
  // Only while the admin allows webhooks (F5).
  {
    path: "interfaces",
    title: "settings.webhooks.title",
    icon: WebhookIcon,
    adminOnly: false,
    needsWebhooks: true,
  },
  { path: "users", title: "settings.users.title", icon: UserCogIcon, adminOnly: true },
  { path: "sign-in", title: "settings.signIn.title", icon: KeyRoundIcon, adminOnly: true },
  { path: "teams", title: "settings.teams.title", icon: UsersIcon, adminOnly: true },
  { path: "customers", title: "settings.customers.title", icon: BuildingIcon, adminOnly: true },
  { path: "labels", title: "settings.labels.title", icon: TagIcon, adminOnly: true },
  { path: "ai", title: "settings.ai.title", icon: SparklesIcon, adminOnly: true },
  { path: "projects", title: "settings.ownerless.title", icon: FolderIcon, adminOnly: true },
  { path: "system", title: "settings.system.title", icon: ServerIcon, adminOnly: true },
  { path: "audit", title: "settings.audit.title", icon: ScrollTextIcon, adminOnly: true },
] as const satisfies readonly {
  path: string;
  title: string;
  icon: LucideIcon;
  adminOnly: boolean;
  needsWebhooks?: boolean;
}[];

/** The index of the settings: on a phone it is the list of sections; elsewhere the first page. */
export function SettingsIndex() {
  const phone = useIsPhone();
  return phone ? null : <Navigate to="appearance" replace />;
}

export function SettingsLayout() {
  const { t } = useTranslation();
  const user = useUser();
  const phone = useIsPhone();
  const admin = user.role === "ADMIN";
  // The page is "Einstellungen" (V38); the tab of the browser names the section that is open.
  const { pathname } = useLocation();
  const section = SETTINGS_SECTIONS.find(
    (entry) =>
      pathname === `/settings/${entry.path}` || pathname.startsWith(`/settings/${entry.path}/`),
  );
  const onList = useMatch("/settings") !== null;
  usePageTitle(t("settings.title"), undefined, section ? t(section.title) : undefined);
  const webhooks = useWebhookStatus().data?.enabled === true;
  // A new version waits (I10): the row of the page that installs it says so.
  const updateWaits = useUpdateInfo(admin).data?.available != null;
  const shown = SETTINGS_SECTIONS.filter((entry) => webhooks || !("needsWebhooks" in entry));
  const groups = [
    { name: "settings.personal", sections: shown.filter((entry) => !entry.adminOnly) },
    {
      name: "settings.administration",
      sections: shown.filter((entry) => entry.adminOnly),
    },
  ].filter((group) => group.sections.length > 0 && (admin || group.name === "settings.personal"));
  // On a phone the sections are a list of their own (V38): first the list, then one page with
  // the way back above it. In a wide window the list stands next to the page.
  const showList = !phone || onList;
  // On a phone list and section replace each other, and the link that was tapped goes with
  // them: the focus goes to the way back in a section, and in the list to the section the
  // user came from.
  const back = useRef<HTMLAnchorElement>(null);
  const list = useRef<HTMLElement>(null);
  const lastSection = useRef<string | null>(null);
  useEffect(() => {
    if (!phone) return;
    const lost = document.activeElement === document.body || document.activeElement === null;
    if (onList) {
      if (lost && lastSection.current) {
        list.current
          ?.querySelector<HTMLElement>(`a[href$="/settings/${lastSection.current}"]`)
          ?.focus();
      }
    } else {
      lastSection.current = section?.path ?? null;
      if (lost) back.current?.focus();
    }
  }, [phone, onList, section?.path]);
  return (
    <div className="flex flex-col gap-4 md:flex-row md:gap-8">
      {showList ? (
        <nav
          ref={list}
          aria-label={t("settings.sections")}
          className="md:-mt-2 md:w-52 md:shrink-0"
        >
          {groups.map((group) => (
            <div key={group.name} className="flex flex-col">
              {/* The caption of a group: small, quiet, as in the sidebar. */}
              <p className="px-2.5 pt-3 pb-1 text-xs font-semibold text-muted-foreground">
                {t(group.name as "settings.personal")}
              </p>
              <ul
                aria-label={t(group.name as "settings.personal")}
                className="flex flex-col gap-0.5"
              >
                {group.sections.map(({ path, title, icon: Icon }) => (
                  <li key={path}>
                    <NavLink
                      to={path}
                      className={({ isActive }) =>
                        cn(
                          "flex min-h-11 items-center gap-2.5 rounded-md px-2.5",
                          isActive
                            ? "bg-secondary font-semibold text-secondary-foreground"
                            : "text-foreground hover:bg-muted",
                        )
                      }
                    >
                      <Icon aria-hidden="true" className="size-4.5 shrink-0" />
                      <span className="min-w-0 flex-1">{t(title)}</span>
                      {path === "system" && updateWaits ? (
                        <Badge tone="accent">{t("settings.system.update.badge")}</Badge>
                      ) : null}
                      {/* On a phone the row leads on: an arrow says so. */}
                      <ChevronRightIcon
                        aria-hidden="true"
                        className="size-4.5 shrink-0 text-muted-foreground md:hidden"
                      />
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      ) : null}
      {phone && onList ? null : (
        // 640 px next to the navigation (V19).
        <div className="flex min-w-0 flex-1 flex-col gap-2 md:max-w-160">
          {phone ? (
            <Button asChild variant="plain" tone="quiet" className="-ml-2 self-start">
              <Link ref={back} to="/settings">
                <ChevronLeftIcon aria-hidden="true" />
                {t("settings.title")}
              </Link>
            </Button>
          ) : null}
          <Outlet />
        </div>
      )}
    </div>
  );
}

/**
 * Admin sections do not exist for members: the page behaves like an unknown address.
 * The API refuses the data anyway; this only keeps the interface honest.
 */
export function AdminOnly({ children }: { children: ReactNode }) {
  const user = useUser();
  return user.role === "ADMIN" ? children : <NotFoundPage />;
}
