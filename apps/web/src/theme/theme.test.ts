import { DEFAULT_THEME } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import { applyTheme, readStoredTheme, storeTheme, THEME_STORAGE_KEYS } from "./theme";

const root = document.documentElement;

describe("theme storage", () => {
  it("falls back to the defaults from design/tokens.json", () => {
    expect(DEFAULT_THEME).toEqual({
      template: "stahlblau",
      mode: "system",
      background: "waves",
      blur: "soft",
    });
    expect(readStoredTheme()).toEqual(DEFAULT_THEME);
  });

  it("round-trips a stored preference", () => {
    storeTheme({ template: "petrol", mode: "dark", background: "leaves", blur: "soft" });
    expect(localStorage.getItem(THEME_STORAGE_KEYS.template)).toBe("petrol");
    expect(localStorage.getItem(THEME_STORAGE_KEYS.mode)).toBe("dark");
    expect(readStoredTheme()).toEqual({
      template: "petrol",
      mode: "dark",
      background: "leaves",
      blur: "soft",
    });
  });

  it("ignores unknown templates and modes", () => {
    localStorage.setItem(THEME_STORAGE_KEYS.template, "neon");
    localStorage.setItem(THEME_STORAGE_KEYS.mode, "dunkel");
    localStorage.setItem(THEME_STORAGE_KEYS.background, "katzen");
    expect(readStoredTheme()).toEqual(DEFAULT_THEME);
  });

  it("keeps a valid half when the other half is invalid", () => {
    localStorage.setItem(THEME_STORAGE_KEYS.template, "beere");
    localStorage.setItem(THEME_STORAGE_KEYS.mode, "");
    expect(readStoredTheme()).toEqual({
      template: "beere",
      mode: "system",
      background: "waves",
      blur: "soft",
    });
  });

  it("never throws when storage is blocked", () => {
    const blocked = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(readStoredTheme(blocked)).toEqual(DEFAULT_THEME);
    expect(() => {
      storeTheme({ template: "tanne", mode: "light", background: "none", blur: "soft" }, blocked);
    }).not.toThrow();
  });
});

describe("applyTheme", () => {
  it("sets data-template and an explicit data-mode", () => {
    applyTheme({ template: "graphit", mode: "light", background: "none", blur: "soft" });
    expect(root).toHaveAttribute("data-template", "graphit");
    expect(root).toHaveAttribute("data-mode", "light");
  });

  it("removes data-mode for the system mode so that CSS follows the device", () => {
    applyTheme({ template: "graphit", mode: "dark", background: "none", blur: "soft" });
    applyTheme({ template: "graphit", mode: "system", background: "none", blur: "soft" });
    expect(root).not.toHaveAttribute("data-mode");
  });
});
