import { SearchIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import { useUser } from "@/auth/user-context";
import { useOpenCommandPalette } from "@/layout/shell-context";
import { cn } from "@/lib/utils";

/**
 * The search field of the header (G1, V51; design guide, "Gestaltung 2": "Kopfzeile"): an
 * area in the well colour with the lens, the word "Suchen" and the key "/". On a phone it is
 * the lens alone. A click, "/" and Ctrl+K open the command search. On the search page it shows
 * the text that was searched for, and opens the command search with it (V24).
 */
export function HeaderSearch() {
  const singleKeys = useUser().singleKeyShortcuts;
  const { t } = useTranslation();
  const openPalette = useOpenCommandPalette();
  const location = useLocation();
  const query =
    location.pathname === "/search"
      ? (new URLSearchParams(location.search).get("q") ?? "").trim()
      : "";
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-keyshortcuts="/ Control+K Meta+K"
      {...(query ? { "aria-label": t("search.openWith", { query }) } : {})}
      onClick={() => {
        openPalette(query);
      }}
      className="relative flex size-control shrink-0 items-center justify-center gap-2 rounded-md text-foreground transition-[background-color,box-shadow] duration-(--dur-state) before:absolute before:inset-x-0 before:-inset-y-1 hover:bg-well md:w-50 md:justify-start md:bg-well md:pr-2.5 md:pl-3 md:text-muted-foreground md:hover:inset-ring md:hover:inset-ring-track"
    >
      <SearchIcon aria-hidden="true" className="size-5 shrink-0 md:size-4" />
      {/* Its name is the word it shows; on a phone, where only the lens is seen, the word is
          there for screen readers. */}
      <span className={cn("min-w-0 truncate max-md:sr-only", query && "md:text-foreground")}>
        {query || t("search.placeholder")}
      </span>
      {/* The key is shown only while keys of one letter work (W5). */}
      <kbd
        hidden={!singleKeys}
        aria-hidden="true"
        className="ml-auto grid h-5 min-w-5 shrink-0 place-items-center rounded-sm bg-card px-1.25 font-sans text-2xs font-semibold text-muted-foreground inset-ring inset-ring-border max-md:hidden"
      >
        /
      </kbd>
    </button>
  );
}
