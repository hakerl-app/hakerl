import { DownloadIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { Button } from "@/components/ui/button";

import { PageHead, Section } from "./section";

/**
 * Einstellungen → Export (F1, spec 4.7): everything the signed-in user can read, as
 * a table for a spreadsheet or as JSON with every detail. The links are plain downloads: the
 * browser saves what the server answers.
 */
export function ExportPage() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      <PageHead title={t("settings.export.title")} hint={t("settings.export.hint")} />
      <ul className="flex flex-col gap-3">
        {(["csv", "json"] as const).map((format) => (
          <li key={format} className="flex flex-col gap-1.5 rounded-lg border bg-card p-3">
            <p>{t(`settings.export.about.${format}`)}</p>
            <div>
              <Button asChild variant="secondary">
                <a href={`/api/export?format=${format}`} download>
                  <DownloadIcon aria-hidden="true" />
                  {t(`settings.export.download.${format}`)}
                </a>
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">{t("settings.export.note")}</p>
      {/* Where people look for it too (V62); the import itself stays under the projects. */}
      <Section title={t("settings.export.import.title")}>
        <p>
          {t("settings.export.import.text")}{" "}
          <Link
            to="/projects/new?weg=datei"
            className="inline-flex min-h-11 items-center font-medium text-secondary-foreground underline"
          >
            {t("settings.export.import.link")}
          </Link>
        </p>
      </Section>
    </div>
  );
}
