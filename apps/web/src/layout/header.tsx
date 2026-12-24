import { MenuIcon } from "lucide-react";
import { type ReactNode, type RefObject, use, useEffect } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { useStreak } from "@/effects/streak";

import type { PageTitle } from "./page-title";
import type { RouteHandle } from "./route-handle";
import { PanelTitleContext } from "./shell-context";

interface HeaderProps {
  /** Opens the navigation drawer; the button is only shown on phones. */
  onOpenMenu: () => void;
  /** The menu button, so that focus can return to it when the drawer closes. */
  menuButtonRef?: RefObject<HTMLButtonElement | null>;
  /** Title set by the current page itself (e.g. a project name); wins over the route's title. */
  pageTitle?: PageTitle | null;
  /** The fixed title of the page shown, from its route. */
  handle?: RouteHandle | undefined;
  /** On the far right: the search (and later the bell). */
  actions?: ReactNode;
  /**
   * Receives the element between title and search that holds the controls of the page shown
   * (view switch, filter, project menu); pages fill it through HeaderActions.
   */
  actionsSlot?: (element: HTMLElement | null) => void;
}

/**
 * Top bar (design guide, "Gestaltung 2"): the title on the left, without a line above it;
 * on the right the controls of the page, the search and the bell.
 */
export function Header({
  onOpenMenu,
  menuButtonRef,
  pageTitle,
  handle,
  actions,
  actionsSlot,
}: HeaderProps) {
  const { t } = useTranslation();
  const title = pageTitle?.title ?? (handle ? t(handle.title) : t("app.name"));
  const sub = pageTitle?.sub;
  const hasTitle = Boolean(pageTitle ?? handle);

  // The tab of the browser has one writer, this effect: it names the task that is open in
  // the panel, else the page.
  const panelTitle = use(PanelTitleContext);
  const tab = panelTitle ?? pageTitle?.tab ?? title;
  const named = panelTitle !== null || hasTitle;
  useEffect(() => {
    document.title = named ? `${tab} – ${t("app.name")}` : t("app.name");
  }, [named, tab, t]);

  return (
    // No frame and no area of its own: the header stands on the page. The title is on the
    // left, on the axis of the content below it.
    // On a phone it is one line: menu, title, the symbols (V36). From 768px on the controls
    // of the page may take a line of their own while the window is narrow.
    <header className="flex items-center gap-x-0.5 px-1.5 pt-3 pb-1 md:flex-wrap md:gap-x-3 md:gap-y-2 md:px-8 md:pt-5 md:pb-3">
      <Button
        ref={menuButtonRef}
        type="button"
        variant="icon"
        className="md:hidden"
        aria-label={t("nav.openMenu")}
        onClick={onOpenMenu}
      >
        <MenuIcon aria-hidden="true" />
      </Button>
      <div className="min-w-0 flex-1 max-md:pl-1.5 md:basis-40">
        {/*
          A long title takes a second line before it is cut (V65). On a phone the lines are
          closer, so that the header stays as low as with one line of old (V36).
        */}
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="name-wrap font-heading text-xl max-md:leading-tight md:text-2xl">
            {title}
          </h1>
          <StreakCounter />
        </div>
        {sub ? <p className="truncate text-muted-foreground md:mt-0.5">{sub}</p> : null}
      </div>
      {/*
        The controls of the page. In a wide window they stand in the line of the title; in a
        narrow one (and on a phone) they take a second line of the header. Without controls
        the element takes no room.
      */}
      <div
        ref={actionsSlot}
        className="flex shrink-0 items-center empty:hidden md:order-last md:basis-full md:flex-wrap md:gap-2 lg:order-none lg:basis-auto"
      />
      {actions}
    </header>
  );
}

/**
 * The counter of the streak (J6): "3 × Hakerl" next to the title from the second done task
 * on. A screen reader hears the steps from the streak itself (StreakProvider).
 */
function StreakCounter() {
  const { t } = useTranslation();
  const { count } = useStreak();
  if (count < 2) return null;
  return (
    <span
      aria-hidden="true"
      data-streak
      className="shrink-0 rounded-full bg-secondary px-2.5 py-1 text-xs font-semibold text-secondary-foreground"
    >
      {t("effects.streak", { count })}
    </span>
  );
}
