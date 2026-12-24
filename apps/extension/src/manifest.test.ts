import { access } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import pkg from "../package.json" with { type: "json" };
import { GECKO_ID, localeMessages, manifest } from "./manifest.ts";
import { languageOf, text, TEXTS } from "./texts.ts";

// The two manifests of the extension (F7) and its words.

describe("the manifests", () => {
  const chromium = manifest("chromium", pkg.version);
  const firefox = manifest("firefox", pkg.version);

  it.each([
    ["chromium", chromium],
    ["firefox", firefox],
  ])("%s: Manifest V3, the version of Hakerl, only the four permissions", (_, each) => {
    expect(each["manifest_version"]).toBe(3);
    expect(each["version"]).toBe(pkg.version);
    expect(each["permissions"]).toEqual(["activeTab", "scripting", "contextMenus", "storage"]);
    // No lasting access to other sites: Hakerl's address is asked for at setup.
    expect(each).not.toHaveProperty("host_permissions");
    expect(each).not.toHaveProperty("content_scripts");
    expect(each["optional_host_permissions"]).toEqual(["https://*/*", "http://*/*"]);
    expect(each["action"]).toMatchObject({ default_popup: "popup.html" });
    expect(each["options_ui"]).toEqual({ page: "options.html", open_in_tab: true });
    expect(each["commands"]).toEqual({
      _execute_action: {
        suggested_key: { default: "Alt+Shift+H" },
        description: "__MSG_commandDescription__",
      },
    });
  });

  it("runs the background as a service worker in Chrome and Edge", () => {
    expect(chromium["background"]).toEqual({ service_worker: "background.js" });
    expect(chromium).not.toHaveProperty("browser_specific_settings");
  });

  it("runs the background as a script in Firefox, with an id of its own", () => {
    expect(firefox["background"]).toEqual({ scripts: ["background.js"] });
    expect(firefox["browser_specific_settings"]).toEqual({
      gecko: {
        id: GECKO_ID,
        strict_min_version: "140.0",
        data_collection_permissions: { required: ["browsingActivity", "websiteContent"] },
      },
    });
  });

  it("names only icons that exist", async () => {
    const icons = chromium["icons"] as Record<string, string>;
    expect(Object.keys(icons)).toEqual(["16", "32", "48", "128"]);
    for (const path of Object.values(icons)) {
      await expect(access(join(import.meta.dirname, "..", path))).resolves.toBeUndefined();
    }
  });

  it("has every text of the manifest in German and English", () => {
    const used = JSON.stringify(chromium)
      .match(/__MSG_(\w+)__/g)
      ?.map((key) => key.slice(6, -2));
    const messages = localeMessages();
    expect(Object.keys(messages)).toEqual(["de", "en"]);
    for (const key of used ?? []) {
      expect(messages["de"]?.[key]?.message).toBeTruthy();
      expect(messages["en"]?.[key]?.message).toBeTruthy();
    }
    expect(chromium["default_locale"]).toBe("de");
  });
});

describe("the words of the extension", () => {
  it("speaks German unless the browser speaks English", () => {
    expect(languageOf("de-AT")).toBe("de");
    expect(languageOf("en-GB")).toBe("en");
    expect(languageOf("fr")).toBe("de");
  });

  it("fills in the placeholders", () => {
    expect(text("de", "connected", { name: "Anna Kern", email: "anna@example.at" })).toBe(
      "Verbunden als Anna Kern (anna@example.at).",
    );
    expect(text("en", "errorServer", { status: 500 })).toBe(
      "Hakerl did not create the task (error 500).",
    );
  });

  it("has every text in both languages", () => {
    expect(Object.keys(TEXTS.en).sort()).toEqual(Object.keys(TEXTS.de).sort());
    for (const value of [...Object.values(TEXTS.de), ...Object.values(TEXTS.en)]) {
      expect(value.trim()).not.toBe("");
    }
  });
});
