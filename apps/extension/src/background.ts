import { browserFetch, failureText, HakerlError, saveTask } from "./api.ts";
import { loadSettings, originPattern } from "./settings.ts";
import { draftFromMenu } from "./task.ts";
import { browserText } from "./texts.ts";

/**
 * The background of the extension (F7): the context menu "In Hakerl speichern" for a page, a
 * link and selected text. It saves straight into the inbox and answers with a sign on the
 * symbol: a tick, or "!" with the reason as the tooltip.
 */

const MENU = "hakerl-save";
const OK_COLOUR = "#1F5FD1";
const FAILED_COLOUR = "#A32626";

async function createMenu(): Promise<void> {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: MENU,
    title: browserText("menuSave"),
    contexts: ["page", "link", "selection"],
  });
}

chrome.runtime.onInstalled.addListener(() => {
  void createMenu();
});
chrome.runtime.onStartup.addListener(() => {
  void createMenu();
});

/** The sign on the symbol of the tab, gone again after a while. */
async function mark(tabId: number | undefined, ok: boolean, title: string): Promise<void> {
  const where = tabId === undefined ? {} : { tabId };
  await chrome.action.setBadgeBackgroundColor({ ...where, color: ok ? OK_COLOUR : FAILED_COLOUR });
  await chrome.action.setBadgeText({ ...where, text: ok ? "✓" : "!" });
  await chrome.action.setTitle({ ...where, title });
  setTimeout(
    () => {
      void chrome.action.setBadgeText({ ...where, text: "" });
      void chrome.action.setTitle({ ...where, title: browserText("actionTitle") });
    },
    ok ? 4000 : 15_000,
  );
}

async function saveFromMenu(
  info: chrome.contextMenus.OnClickData,
  tab: chrome.tabs.Tab | undefined,
): Promise<void> {
  const settings = await loadSettings();
  if (!settings) {
    await chrome.runtime.openOptionsPage();
    return;
  }
  if (!(await chrome.permissions.contains({ origins: [originPattern(settings.base)] }))) {
    await mark(tab?.id, false, browserText("permissionDenied"));
    return;
  }
  // Firefox tells the text of a link, Chrome does not.
  const { linkText } = info as { linkText?: string };
  const draft = draftFromMenu({ ...info, linkText }, tab);
  if (draft.title === "") return;
  try {
    await saveTask(browserFetch, settings, "inbox", draft);
    await mark(tab?.id, true, browserText("saved"));
  } catch (failure) {
    const known = failure instanceof HakerlError ? failure : new HakerlError("server", null);
    await mark(
      tab?.id,
      false,
      browserText(failureText(known.failure), { status: known.status ?? "–" }),
    );
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU) void saveFromMenu(info, tab);
});
