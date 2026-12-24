import type { AiSource } from "@hakerl/shared";

/** The most sources a suggestion names. */
const SOURCES_MAX = 10;
const TITLE_MAX = 200;

/** An address in one way of writing, or null when it is not one of the web. */
function webAddress(text: string): string | null {
  try {
    const url = new URL(text.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * The sources of a suggestion (K10): of the addresses the model names, only those that the
 * searches of this very call found, each once, with the title of the result. An address the
 * model made up, or took from the text of a task or a page, never reaches the user as a link.
 */
export function usedSources(named: readonly string[], found: readonly AiSource[]): AiSource[] {
  const known = new Map<string, AiSource>();
  for (const page of found) {
    const url = webAddress(page.url);
    if (url === null || known.has(url)) continue;
    const title = page.title.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
    known.set(url, { title: title === "" ? new URL(url).hostname : title, url });
  }
  const urls = new Set(named.flatMap((text) => webAddress(text) ?? []));
  return [...urls].flatMap((url) => known.get(url) ?? []).slice(0, SOURCES_MAX);
}
