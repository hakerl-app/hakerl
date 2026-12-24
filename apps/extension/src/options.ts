import { browserFetch, failureText, HakerlError, whoAmI } from "./api.ts";
import { element, fieldError, fillTexts } from "./dom.ts";
import {
  clearSettings,
  loadSettings,
  originPattern,
  parseAddress,
  type Settings,
  saveSettings,
} from "./settings.ts";
import { browserText } from "./texts.ts";

/**
 * The settings of the extension (F7): the address of Hakerl and an access token "Lesen und
 * schreiben". The permission is asked for this one address only; GET /api/auth/me says whom
 * the token belongs to. "Trennen" forgets the token and gives the permission back.
 */

const form = element("form", HTMLFormElement);
const address = element("address", HTMLInputElement);
const addressError = element("address-error", HTMLParagraphElement);
const token = element("token", HTMLInputElement);
const tokenHint = element("token-hint", HTMLParagraphElement);
const tokenError = element("token-error", HTMLParagraphElement);
const insecure = element("insecure", HTMLParagraphElement);
const error = element("error", HTMLParagraphElement);
const status = element("status", HTMLParagraphElement);
const save = element("save", HTMLButtonElement);
const disconnect = element("disconnect", HTMLButtonElement);

let current: Settings | null = null;

function show(settings: Settings | null): void {
  current = settings;
  address.value = settings?.base ?? address.value;
  token.value = "";
  tokenHint.textContent = browserText(settings ? "tokenStored" : "tokenHint");
  status.textContent = settings
    ? browserText("connected", { name: settings.name, email: settings.email })
    : "";
  disconnect.hidden = settings === null;
  showInsecure();
}

function showInsecure(): void {
  const parsed = parseAddress(address.value);
  insecure.hidden = !(parsed.ok && parsed.insecure);
}

address.addEventListener("input", showInsecure);

/** Gives back the permission for an address that is no longer used, unless `kept` needs it. */
async function release(origin: string, kept?: string): Promise<void> {
  if (kept !== undefined && originPattern(kept) === originPattern(origin)) return;
  try {
    await chrome.permissions.remove({ origins: [originPattern(origin)] });
  } catch {
    // Already gone.
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  error.textContent = "";
  const parsed = parseAddress(address.value);
  const typed = token.value.trim();
  // The stored token stays for the same address when the field is left empty.
  const secret = typed || (parsed.ok && current?.base === parsed.origin ? current.token : "");
  fieldError(address, addressError, parsed.ok ? null : browserText("invalidAddress"));
  fieldError(token, tokenError, secret === "" ? browserText("tokenRequired") : null);
  if (!parsed.ok) {
    address.focus();
    return;
  }
  if (secret === "") {
    token.focus();
    return;
  }
  // The browser asks only within the click: the question comes before anything else waits.
  const asked = chrome.permissions.request({ origins: [originPattern(parsed.origin)] });
  void check(asked, parsed.origin, secret);
});

async function check(asked: Promise<boolean>, origin: string, secret: string): Promise<void> {
  if (!(await asked.catch(() => false))) {
    error.textContent = browserText("permissionDenied");
    return;
  }
  save.disabled = true;
  save.textContent = browserText("checking");
  try {
    const me = await whoAmI(browserFetch, origin, secret);
    const before = current;
    const settings: Settings = { base: origin, token: secret, name: me.name, email: me.email };
    await saveSettings(settings);
    if (before) await release(before.base, origin);
    show(settings);
    status.focus();
  } catch (failure) {
    const known = failure instanceof HakerlError ? failure : new HakerlError("server", null);
    error.textContent = browserText(failureText(known.failure), { status: known.status ?? "–" });
    await release(origin, current?.base);
  } finally {
    save.disabled = false;
    save.textContent = browserText("saveAndCheck");
  }
}

disconnect.addEventListener("click", () => {
  void (async () => {
    const before = current;
    await clearSettings();
    if (before) await release(before.base);
    show(null);
    status.textContent = browserText("disconnected");
    status.focus();
  })();
});

fillTexts();
void loadSettings().then(show);
