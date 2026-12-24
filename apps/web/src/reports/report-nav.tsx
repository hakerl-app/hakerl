import { useTranslation } from "react-i18next";
import { NavLink } from "react-router";

import { REPORTS } from "@/layout/navigation";
import { cn } from "@/lib/utils";

/** The way between the pages of "Auswertung" (A19, C17, C18); stands on top of each. */
export function ReportNav() {
  const { t } = useTranslation();
  return (
    <nav aria-label={t("nav.reports")}>
      <ul className="flex flex-wrap gap-1">
        {REPORTS.map((report) => (
          <li key={report.id}>
            <NavLink
              to={report.path}
              className={({ isActive }) =>
                cn(
                  "flex min-h-11 items-center rounded-md px-3 font-medium",
                  // The page shown differs by weight and aria-current, not by colour alone.
                  isActive
                    ? "bg-secondary font-semibold text-secondary-foreground"
                    : "text-foreground hover:bg-muted",
                )
              }
            >
              {t(`pages.${report.id}.title`)}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
