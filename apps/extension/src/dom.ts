import { languageOf, text, type TextKey } from "./texts.ts";

/** Helpers of the two pages: elements by id and the texts in the language of the browser. */

export function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`Missing #${id}`);
  return found;
}

/** Fills every element with `data-text` with its text and sets the language of the page. */
export function fillTexts(): void {
  const language = languageOf(chrome.i18n.getUILanguage());
  document.documentElement.lang = language;
  for (const node of document.querySelectorAll<HTMLElement>("[data-text]")) {
    const key = node.dataset["text"] as TextKey;
    node.textContent = text(language, key);
  }
}

/** Shows an error at its field, or takes it away. */
export function fieldError(input: HTMLElement, message: HTMLElement, value: string | null): void {
  message.textContent = value ?? "";
  if (value === null) input.removeAttribute("aria-invalid");
  else input.setAttribute("aria-invalid", "true");
}
