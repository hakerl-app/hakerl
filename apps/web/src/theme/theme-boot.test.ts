import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { ThemePreference } from "@hakerl/shared";
import { describe, expect, it } from "vitest";

import { applyTheme, readStoredTheme, storeTheme } from "./theme";

const bootScript = readFileSync(resolve(import.meta.dirname, "../../public/theme-boot.js"), "utf8");
const root = document.documentElement;

function runBootScript(): void {
  root.removeAttribute("data-template");
  root.removeAttribute("data-mode");
  // The script is a classic browser script; indirect eval runs it in the global scope.
  (0, eval)(bootScript);
}

function attributes() {
  return { template: root.getAttribute("data-template"), mode: root.getAttribute("data-mode") };
}

describe("public/theme-boot.js", () => {
  it.each<ThemePreference>([
    { template: "petrol", mode: "dark", background: "waves", blur: "soft" },
    { template: "graphit", mode: "light", background: "waves", blur: "soft" },
    { template: "beere", mode: "system", background: "waves", blur: "soft" },
  ])("sets the same attributes as the app for $template/$mode", (theme) => {
    storeTheme(theme);
    runBootScript();
    const fromBoot = attributes();

    applyTheme(readStoredTheme());
    expect(fromBoot).toEqual(attributes());
    expect(fromBoot).toEqual({
      template: theme.template,
      mode: theme.mode === "system" ? null : theme.mode,
    });
  });

  it("ignores missing or malformed values", () => {
    localStorage.setItem("hakerl.template", '"><script>');
    localStorage.setItem("hakerl.mode", "neon");
    runBootScript();
    expect(attributes()).toEqual({ template: null, mode: null });
  });

  it("sets the language and its manifest before the app starts (J8)", () => {
    const link = document.createElement("link");
    link.rel = "manifest";
    link.setAttribute("href", "/manifest.webmanifest");
    document.head.append(link);
    root.lang = "de";
    runBootScript();
    expect([root.lang, link.getAttribute("href")]).toEqual(["de", "/manifest.webmanifest"]);
    localStorage.setItem("hakerl.language", "en");
    runBootScript();
    expect([root.lang, link.getAttribute("href")]).toEqual(["en-GB", "/manifest.en.webmanifest"]);
    link.remove();
    root.lang = "de";
  });
});
