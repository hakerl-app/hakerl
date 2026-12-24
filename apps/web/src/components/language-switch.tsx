import { type Language, languageOf, LANGUAGES } from "@hakerl/shared";
import { useTranslation } from "react-i18next";

import { useUpdateProfile } from "@/auth/auth";
import { useUser } from "@/auth/user-context";
import { Segmented } from "@/components/ui/checkbox";
import { showLanguage } from "@/i18n";
import { holdChosenLanguage } from "@/i18n/device-language";

/** Each language is written in itself: whoever does not read the page still finds it. */
const NAMES: Readonly<Record<Language, string>> = { de: "Deutsch", en: "English" };

/** The switch "DE | EN" (J8), or with the names of the languages in full. */
export function LanguageChoice({
  name,
  full = false,
  className,
  value,
  onValueChange,
}: {
  name: string;
  full?: boolean;
  className?: string | undefined;
  value: Language;
  onValueChange: (language: Language) => void;
}) {
  const { t } = useTranslation();
  return (
    <Segmented
      name={name}
      aria-label={t("language.label")}
      className={className}
      value={value}
      onValueChange={onValueChange}
      options={LANGUAGES.map((language) => ({
        value: language,
        label: full ? (
          <span lang={language}>{NAMES[language]}</span>
        ) : (
          <>
            <span aria-hidden="true">{language.toUpperCase()}</span>
            <span lang={language} className="sr-only">
              {NAMES[language]}
            </span>
          </>
        ),
      }))}
    />
  );
}

/** For somebody who is signed in: the choice goes into the account and to all devices. */
export function LanguageSwitch(props: { name: string; full?: boolean; className?: string }) {
  const { i18n } = useTranslation();
  const user = useUser();
  const update = useUpdateProfile();
  return (
    <LanguageChoice
      {...props}
      value={languageOf(i18n.language)}
      onValueChange={(language) => {
        showLanguage(language);
        update.mutate(
          { language },
          {
            // Not saved: the page says again what the account says.
            onError: () => {
              showLanguage(user.language);
            },
          },
        );
      }}
    />
  );
}

/** On the pages before the app: the choice waits for the sign-in and goes into the account. */
export function DeviceLanguageSwitch({ className }: { className?: string }) {
  const { i18n } = useTranslation();
  return (
    <LanguageChoice
      name="device-language"
      className={className}
      value={languageOf(i18n.language)}
      onValueChange={(language) => {
        holdChosenLanguage(language);
        showLanguage(language);
      }}
    />
  );
}
