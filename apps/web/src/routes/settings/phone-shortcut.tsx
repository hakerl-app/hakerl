import { useTranslation } from "react-i18next";

import { CopyButton } from "@/components/copy-button";

import { Section } from "./section";

/** The way a shortcut on an iPhone puts a task into the inbox (H3). */
export const SHORTCUT_PATH = "/api/inbox/tasks";

/**
 * Einstellungen → Sicherheit, "Kurzbefehl fürs Handy" (H3, plan step 16):
 * three sentences on how a shortcut on an iPhone sends what is shared to the own inbox, the
 * address to copy, and the warning never to hand the shortcut on, because the token is in it.
 */
export function PhoneShortcutSection() {
  const { t } = useTranslation();
  const address = `${window.location.origin}${SHORTCUT_PATH}`;
  return (
    <Section title={t("settings.shortcut.title")} hint={t("settings.shortcut.hint")}>
      <ol className="flex max-w-xl list-decimal flex-col gap-1 pl-6">
        <li>{t("settings.shortcut.stepToken")}</li>
        <li>{t("settings.shortcut.stepShortcut")}</li>
        <li>{t("settings.shortcut.stepShare")}</li>
      </ol>
      <div className="flex max-w-xl flex-col gap-3 rounded-lg border bg-card p-3">
        <code className="self-stretch rounded-lg border bg-background p-3 font-mono text-sm break-all">
          {address}
        </code>
        <div className="flex flex-wrap items-center gap-2">
          <CopyButton value={address} what={t("settings.shortcut.copyWhat")} />
        </div>
      </div>
      <p className="max-w-xl text-sm text-muted-foreground">{t("settings.shortcut.secret")}</p>
    </Section>
  );
}
