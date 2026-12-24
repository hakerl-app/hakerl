import {
  browserFetch,
  chosenTarget,
  failureText,
  HakerlError,
  type Place,
  places,
  saveTask,
} from "./api.ts";
import { element, fieldError, fillTexts } from "./dom.ts";
import {
  loadSettings,
  loadTarget,
  originPattern,
  type Settings,
  saveTarget,
  type Target,
} from "./settings.ts";
import { draftOf } from "./task.ts";
import { browserText } from "./texts.ts";

/**
 * The window of the symbol (F7, also Alt+Shift+H): title of the page, selected text as the
 * note, the place (inbox or a list or project with "Bearbeiten"; the last one stays) and
 * "Anlegen". Afterwards "Gespeichert" with a link to the task.
 */

const setup = element("setup", HTMLDivElement);
const form = element("form", HTMLFormElement);
const title = element("title", HTMLInputElement);
const titleError = element("title-error", HTMLParagraphElement);
const note = element("note", HTMLTextAreaElement);
const target = element("target", HTMLSelectElement);
const error = element("error", HTMLParagraphElement);
const create = element("create", HTMLButtonElement);
const done = element("done", HTMLDivElement);
const doneText = element("done-text", HTMLParagraphElement);
const open = element("open", HTMLAnchorElement);

function openSettings(): void {
  void chrome.runtime.openOptionsPage().then(() => {
    window.close();
  });
}

element("setup-button", HTMLButtonElement).addEventListener("click", openSettings);
element("settings", HTMLButtonElement).addEventListener("click", openSettings);

function failureMessage(failure: unknown): string {
  const known = failure instanceof HakerlError ? failure : new HakerlError("server", null);
  return browserText(failureText(known.failure), { status: known.status ?? "–" });
}

/** The selected text of the tab; nothing where the browser allows no script (its own pages). */
async function selectedText(tabId: number): Promise<string> {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => window.getSelection()?.toString() ?? "",
    });
    return typeof result?.result === "string" ? result.result : "";
  } catch {
    return "";
  }
}

function option(value: string, label: string): HTMLOptionElement {
  const node = document.createElement("option");
  node.value = value;
  node.textContent = label;
  return node;
}

/** The inbox first, then the lists and the projects, each under its heading. */
function fillTargets(available: readonly Place[], chosen: Target): void {
  target.replaceChildren(option("inbox", browserText("inbox")));
  for (const kind of ["LIST", "PROJECT"] as const) {
    const ofKind = available.filter((place) => place.kind === kind);
    if (ofKind.length === 0) continue;
    const group = document.createElement("optgroup");
    group.label = browserText(kind === "LIST" ? "lists" : "projects");
    group.append(...ofKind.map((place) => option(place.id, place.name)));
    target.append(group);
  }
  target.value = chosen === "inbox" ? "inbox" : chosen.projectId;
}

function chosenOf(value: string): Target {
  return value === "inbox" ? "inbox" : { projectId: value };
}

async function start(): Promise<void> {
  fillTexts();
  const settings = await loadSettings();
  if (!settings) {
    setup.hidden = false;
    return;
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const selection = tab?.id === undefined ? "" : await selectedText(tab.id);
  const draft = draftOf({ title: tab?.title, url: tab?.url, selection });
  title.value = draft.title;
  note.value = draft.note;
  target.replaceChildren(option("inbox", browserText("inbox")));
  form.hidden = false;
  title.focus();
  title.select();

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void save(settings, draft.url);
  });

  if (!(await chrome.permissions.contains({ origins: [originPattern(settings.base)] }))) {
    error.textContent = browserText("permissionDenied");
    create.disabled = true;
    return;
  }
  try {
    const available = await places(browserFetch, settings, chrome.i18n.getUILanguage());
    fillTargets(available, chosenTarget(await loadTarget(), available));
  } catch (failure) {
    // The inbox still works without the list of places, unless the token is the trouble.
    error.textContent = failureMessage(failure);
  }
}

async function save(settings: Settings, url: string): Promise<void> {
  const typed = title.value.trim();
  fieldError(title, titleError, typed === "" ? browserText("titleRequired") : null);
  if (typed === "") {
    title.focus();
    return;
  }
  error.textContent = "";
  create.disabled = true;
  create.textContent = browserText("creating");
  const chosen = chosenOf(target.value);
  try {
    const saved = await saveTask(browserFetch, settings, chosen, {
      title: typed,
      note: note.value,
      url,
    });
    await saveTarget(chosen);
    open.href = saved.link;
    form.hidden = true;
    done.hidden = false;
    doneText.focus();
  } catch (failure) {
    error.textContent = failureMessage(failure);
    create.disabled = false;
    create.textContent = browserText("create");
  }
}

open.addEventListener("click", (event) => {
  event.preventDefault();
  void chrome.tabs.create({ url: open.href }).then(() => {
    window.close();
  });
});

void start();
