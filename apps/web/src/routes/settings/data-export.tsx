import { DownloadIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";

import { Section } from "./section";

/**
 * Einstellungen → Sicherheit → "Auskunft über meine Daten" (I6): everything Hakerl keeps about
 * the user as one JSON file. A plain download: the browser saves what the server answers.
 */
export function DataExportSection() {
  const { t } = useTranslation();
  return (
    <Section title={t("settings.security.dataExport")} hint={t("settings.security.dataExportHint")}>
      <div>
        <Button asChild variant="secondary">
          <a href="/api/me/data-export" download>
            <DownloadIcon aria-hidden="true" />
            {t("settings.security.dataExportDownload")}
          </a>
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("settings.security.dataExportNote")}</p>
    </Section>
  );
}
