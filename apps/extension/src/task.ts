/**
 * The task a page becomes (F7), by the rule of a share from a phone (H3, spec 4.18):
 * the title as typed, cut to 300 characters at a space with "…"; the description holds the
 * whole title where it had to be cut, the note, and the address of the page on a line of its
 * own unless the note already holds it; at most 20 000 characters.
 */

export const TITLE_MAX = 300;
export const DESCRIPTION_MAX = 20_000;
/** What POST /api/inbox/tasks takes as a title, before it cuts it to 300 itself. */
export const SHARE_TITLE_MAX = 1000;

/** What the window or the context menu has of a page. */
export interface PageDraft {
  readonly title: string;
  readonly note: string;
  readonly url: string;
}

interface Fitted {
  readonly text: string;
  readonly cut: boolean;
}

/** Cut before `limit`, at the last space if there is one in the second half, never in a pair. */
function fit(value: string, limit: number): Fitted {
  if (value.length <= limit) return { text: value, cut: false };
  let end = limit - 1;
  const space = value.lastIndexOf(" ", end);
  if (space >= limit / 2) end = space;
  const last = value.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return { text: `${value.slice(0, end).trimEnd()}…`, cut: true };
}

/** Only addresses of web pages go into a task, never chrome:// or a file. */
export function isWebAddress(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

/** The fields of POST /api/projects/:projectId/tasks. */
export function taskFromPage(draft: PageDraft): { title: string; description: string } {
  const headline = draft.title.replace(/\s+/g, " ").trim();
  const note = draft.note.replace(/\r\n?/g, "\n").trim();
  const url = isWebAddress(draft.url) ? draft.url.trim() : "";
  const fitted = fit(headline, TITLE_MAX);
  const parts = [
    ...(fitted.cut ? [headline] : []),
    ...(note ? [note] : []),
    ...(url && url !== headline && !note.includes(url) ? [url] : []),
  ];
  return { title: fitted.text, description: fit(parts.join("\n\n"), DESCRIPTION_MAX).text };
}

/** The body of POST /api/inbox/tasks: the server applies the same rule. */
export function shareFromPage(draft: PageDraft): {
  title: string;
  text?: string;
  url?: string;
  parse: false;
} {
  const title = fit(draft.title.replace(/\s+/g, " ").trim(), SHARE_TITLE_MAX).text;
  const note = draft.note.replace(/\r\n?/g, "\n").trim();
  const url = isWebAddress(draft.url) ? draft.url.trim() : "";
  return {
    title,
    ...(note ? { text: fit(note, DESCRIPTION_MAX).text } : {}),
    ...(url ? { url } : {}),
    parse: false,
  };
}

/**
 * What the window shows first: the title of the page (or its address where it has none) and
 * the selected text as the note.
 */
export function draftOf(page: {
  readonly title?: string | undefined;
  readonly url?: string | undefined;
  readonly selection?: string | undefined;
}): PageDraft {
  const url = page.url ?? "";
  const title = (page.title ?? "").trim();
  return {
    title: title !== "" ? title : isWebAddress(url) ? url : "",
    note: (page.selection ?? "").trim(),
    url,
  };
}

/**
 * What the context menu saves (F7): the page, a link or the selected text. A link becomes a
 * task with its own address; its text is its title where the browser tells it.
 */
export function draftFromMenu(
  info: {
    readonly linkUrl?: string | undefined;
    readonly linkText?: string | undefined;
    readonly selectionText?: string | undefined;
    readonly pageUrl?: string | undefined;
  },
  tab: { readonly title?: string | undefined; readonly url?: string | undefined } | undefined,
): PageDraft {
  if (info.linkUrl) {
    const linkText = (info.linkText ?? "").trim();
    return { title: linkText !== "" ? linkText : info.linkUrl, note: "", url: info.linkUrl };
  }
  return draftOf({
    title: tab?.title,
    url: info.pageUrl ?? tab?.url,
    selection: info.selectionText,
  });
}
