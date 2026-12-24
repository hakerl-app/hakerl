import { PrinterIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";

import { Button } from "@/components/ui/button";

import { printPathOf } from "./print-path";

/**
 * „Drucken“ as a sign in the header of a view on the desktop (B9): it opens the print view of
 * the page, which brings up the print dialog once. Nothing where the page has no print view.
 */
export function PrintButton() {
  const { t } = useTranslation();
  const location = useLocation();
  const path = printPathOf(location.pathname, location.search);
  if (!path) return null;
  return (
    <Button asChild variant="icon" title={t("print.print")}>
      <Link to={path} state={{ print: true }} aria-label={t("print.print")}>
        <PrinterIcon aria-hidden="true" />
      </Link>
    </Button>
  );
}
