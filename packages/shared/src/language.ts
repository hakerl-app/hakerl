/** The languages of Hakerl (J3, J8). German is the reference and the default. */
export const LANGUAGES = ["de", "en"] as const;
export type Language = (typeof LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = "de";

/** How days, times and numbers are written: English the British way, 24 Dec 2026, 14:30. */
export const LANGUAGE_LOCALES: Readonly<Record<Language, string>> = { de: "de", en: "en-GB" };

export function isLanguage(value: unknown): value is Language {
  return LANGUAGES.some((language) => language === value);
}

/** The language of a stored or a browser's value ("en-US"); what is unknown is German. */
export function languageOf(value: string | null | undefined): Language {
  const short = value?.toLowerCase().split("-")[0];
  return isLanguage(short) ? short : DEFAULT_LANGUAGE;
}
