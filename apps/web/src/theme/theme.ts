import {
  DEFAULT_THEME,
  isTemplateId,
  isThemeBackground,
  isThemeBlur,
  isThemeMode,
  type ThemePreference,
} from "@hakerl/shared";

/**
 * Storage keys; public/theme-boot.js reads the first two before the app starts. The picture
 * (V72) is drawn by the app itself, so it needs no attribute.
 */
export const THEME_STORAGE_KEYS = {
  template: "hakerl.template",
  mode: "hakerl.mode",
  background: "hakerl.background",
  blur: "hakerl.blur",
} as const;

/**
 * Reads the stored preference. Missing, unknown or unreadable values fall back to the defaults
 * from design/tokens.json; this never throws (storage can be blocked in private mode).
 */
export function readStoredTheme(storage?: Pick<Storage, "getItem">): ThemePreference {
  try {
    const source = storage ?? window.localStorage;
    const template = source.getItem(THEME_STORAGE_KEYS.template);
    const mode = source.getItem(THEME_STORAGE_KEYS.mode);
    const background = source.getItem(THEME_STORAGE_KEYS.background);
    const blur = source.getItem(THEME_STORAGE_KEYS.blur);
    return {
      template: isTemplateId(template) ? template : DEFAULT_THEME.template,
      mode: isThemeMode(mode) ? mode : DEFAULT_THEME.mode,
      background: isThemeBackground(background) ? background : DEFAULT_THEME.background,
      blur: isThemeBlur(blur) ? blur : DEFAULT_THEME.blur,
    };
  } catch {
    return DEFAULT_THEME;
  }
}

export function storeTheme(theme: ThemePreference, storage?: Pick<Storage, "setItem">): void {
  try {
    const target = storage ?? window.localStorage;
    target.setItem(THEME_STORAGE_KEYS.template, theme.template);
    target.setItem(THEME_STORAGE_KEYS.mode, theme.mode);
    target.setItem(THEME_STORAGE_KEYS.background, theme.background);
    target.setItem(THEME_STORAGE_KEYS.blur, theme.blur);
  } catch {
    // Storage is blocked: the choice only lasts for this page view.
  }
}

/**
 * Mirrors the preference onto <html>: data-template always, data-mode only for an explicit mode.
 * Without data-mode the CSS follows prefers-color-scheme ("system").
 */
export function applyTheme(
  theme: ThemePreference,
  root: HTMLElement = document.documentElement,
): void {
  root.setAttribute("data-template", theme.template);
  if (theme.mode === "system") {
    root.removeAttribute("data-mode");
  } else {
    root.setAttribute("data-mode", theme.mode);
  }
}
