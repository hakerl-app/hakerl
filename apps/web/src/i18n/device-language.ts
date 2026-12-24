import { isLanguage, type Language, languageOf } from "@hakerl/shared";

/** The language this browser showed last; public/theme-boot.js reads it before the app starts. */
export const LANGUAGE_KEY = "hakerl.language";
/** A language chosen on the sign-in page, on its way into the account (J8). */
const CHOSEN_KEY = "hakerl.language.chosen";

/**
 * The language before anybody has signed in: the one this browser showed last, else the
 * browser's own when Hakerl has it, else German. Never throws: storage can be blocked.
 */
export function deviceLanguage(): Language {
  try {
    const stored = window.localStorage.getItem(LANGUAGE_KEY);
    if (isLanguage(stored)) return stored;
  } catch {
    // Storage is blocked: what the browser says counts.
  }
  return languageOf(typeof navigator === "undefined" ? null : navigator.language);
}

export function storeLanguage(language: Language): void {
  try {
    window.localStorage.setItem(LANGUAGE_KEY, language);
  } catch {
    // Storage is blocked: the account still knows the language.
  }
}

/** Kept for this tab only, also over the way to Microsoft and back. */
export function holdChosenLanguage(language: Language): void {
  try {
    window.sessionStorage.setItem(CHOSEN_KEY, language);
  } catch {
    // Without it the account's language counts after the sign-in.
  }
}

export function chosenLanguage(): Language | null {
  try {
    const chosen = window.sessionStorage.getItem(CHOSEN_KEY);
    return isLanguage(chosen) ? chosen : null;
  } catch {
    return null;
  }
}

export function forgetChosenLanguage(): void {
  try {
    window.sessionStorage.removeItem(CHOSEN_KEY);
  } catch {
    // Nothing was kept.
  }
}
