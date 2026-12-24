import { DownloadIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { CopyButton } from "@/components/copy-button";
import { Button } from "@/components/ui/button";

import { Section } from "./section";

/** Where the web server delivers the browser extension (F7, docs/ANBINDUNGEN.md). */
const EXTENSION_FILES = {
  chromium: "/erweiterung/hakerl-chromium.zip",
  firefox: "/erweiterung/hakerl-firefox.zip",
} as const;

/**
 * Einstellungen → Sicherheit, "Browser-Erweiterung" (F7, plan step 9): the
 * two files to download, how each browser takes them, three steps to set it up with a token,
 * and the address of this Hakerl to copy into the settings of the extension.
 */
export function BrowserExtensionSection() {
  const { t } = useTranslation();
  const address = window.location.origin;
  return (
    <Section title={t("settings.extension.title")} hint={t("settings.extension.hint")}>
      <ul className="flex max-w-xl flex-col gap-3">
        {(["chromium", "firefox"] as const).map((browser) => (
          <li key={browser} className="flex flex-col gap-1.5 rounded-lg border bg-card p-3">
            <p className="font-medium">{t(`settings.extension.browsers.${browser}`)}</p>
            <p className="text-sm text-muted-foreground">
              {t(`settings.extension.install.${browser}`)}
            </p>
            <div>
              {/* At 320 px the words break into two lines instead of going beyond the edge. */}
              <Button
                asChild
                variant="secondary"
                className="h-auto min-h-control py-1.5 whitespace-normal"
              >
                <a href={EXTENSION_FILES[browser]} download>
                  <DownloadIcon aria-hidden="true" />
                  {t(`settings.extension.download.${browser}`)}
                </a>
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <ol className="flex max-w-xl list-decimal flex-col gap-1 pl-6">
        <li>{t("settings.extension.stepInstall")}</li>
        <li>{t("settings.extension.stepToken")}</li>
        <li>{t("settings.extension.stepSetUp")}</li>
      </ol>
      <div className="flex max-w-xl flex-col gap-3 rounded-lg border bg-card p-3">
        <code className="self-stretch rounded-lg border bg-background p-3 font-mono text-sm break-all">
          {address}
        </code>
        <div className="flex flex-wrap items-center gap-2">
          <CopyButton value={address} what={t("settings.extension.copyWhat")} />
        </div>
      </div>
      <p className="max-w-xl text-sm text-muted-foreground">{t("settings.extension.use")}</p>
    </Section>
  );
}
