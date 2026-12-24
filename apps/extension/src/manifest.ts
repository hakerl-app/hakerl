import { TEXTS } from "./texts.ts";

/**
 * The two manifests of the extension (F7), Manifest V3. Chrome and Edge run the background as
 * a service worker, Firefox as a background script with its own id. The permissions are the
 * same: the active tab when the user clicks, the selected text of that tab, the context menu
 * and the local storage. Access to Hakerl is asked for at setup, for its one address only.
 */
export type BrowserTarget = "chromium" | "firefox";

export const ICON_SIZES = [16, 32, 48, 128] as const;

/**
 * The id of the extension in Firefox. An id is unique at addons.mozilla.org: whoever signs the
 * extension sets an id of their own first (docs/ANBINDUNGEN.md).
 */
export const GECKO_ID = "erweiterung@hakerl.local";

const icons = Object.fromEntries(
  ICON_SIZES.map((size) => [String(size), `icons/icon-${String(size)}.png`]),
);

export function manifest(target: BrowserTarget, version: string): Record<string, unknown> {
  return {
    manifest_version: 3,
    name: "__MSG_extName__",
    description: "__MSG_extDescription__",
    version,
    default_locale: "de",
    icons,
    action: {
      default_title: "__MSG_actionTitle__",
      default_popup: "popup.html",
      default_icon: icons,
    },
    options_ui: { page: "options.html", open_in_tab: true },
    permissions: ["activeTab", "scripting", "contextMenus", "storage"],
    // Asked for at setup, for the one address of Hakerl the user types in.
    optional_host_permissions: ["https://*/*", "http://*/*"],
    commands: {
      _execute_action: {
        suggested_key: { default: "Alt+Shift+H" },
        description: "__MSG_commandDescription__",
      },
    },
    background:
      target === "chromium" ? { service_worker: "background.js" } : { scripts: ["background.js"] },
    ...(target === "firefox"
      ? {
          browser_specific_settings: {
            gecko: {
              id: GECKO_ID,
              strict_min_version: "140.0",
              // Address, title and selected text of a page go to the user's own Hakerl.
              data_collection_permissions: { required: ["browsingActivity", "websiteContent"] },
            },
          },
        }
      : { minimum_chrome_version: "120" }),
  };
}

/** The texts of the manifest in `_locales/<language>/messages.json`. */
export function localeMessages(): Record<string, Record<string, { message: string }>> {
  const keys = ["extName", "extDescription", "actionTitle", "commandDescription"] as const;
  return Object.fromEntries(
    Object.entries(TEXTS).map(([language, texts]) => [
      language,
      Object.fromEntries(keys.map((key) => [key, { message: texts[key] }])),
    ]),
  );
}
