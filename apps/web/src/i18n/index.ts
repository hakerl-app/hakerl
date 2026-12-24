import { type Language, LANGUAGE_LOCALES, languageOf, LANGUAGES } from "@hakerl/shared";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import { deviceLanguage, storeLanguage } from "./device-language";
import de from "./locales/de.json";
import en from "./locales/en.json";

export const defaultNS = "common";

/** Bundled resources: no HTTP backend, so translations are available synchronously. */
export const resources = {
  de: { common: de },
  en: { common: en },
} as const;

/** What belongs to the page itself: its language, and the manifest with the names in it. */
function markPage(locale: string): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = locale;
  document
    .querySelector('link[rel="manifest"]')
    ?.setAttribute(
      "href",
      languageOf(locale) === "en" ? "/manifest.en.webmanifest" : "/manifest.webmanifest",
    );
}

i18n.on("languageChanged", markPage);

/**
 * `i18n.language` is a locale ("de", "en-GB"): every day, time and number is written with it.
 * The texts of "en" serve "en-GB" (J8). German is the reference: what is missing shows German.
 */
void i18n.use(initReactI18next).init({
  resources,
  lng: LANGUAGE_LOCALES[deviceLanguage()],
  fallbackLng: "de",
  supportedLngs: [...LANGUAGES, ...Object.values(LANGUAGE_LOCALES)],
  defaultNS,
  interpolation: { escapeValue: false }, // React escapes already.
});

/** The language on screen now. */
export const shownLanguage = (): Language => languageOf(i18n.language);

/** Shows the interface in this language at once, and at the next start of this browser. */
export function showLanguage(language: Language): void {
  storeLanguage(language);
  if (shownLanguage() !== language) void i18n.changeLanguage(LANGUAGE_LOCALES[language]);
}

export default i18n;
