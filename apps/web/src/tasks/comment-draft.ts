/**
 * A comment that is written and not sent stays in the browser as a draft at its task (V6):
 * closing the task asks nothing, and the text is there again the next time. The draft belongs
 * to the user who wrote it and is dropped when they sign out.
 */
export interface CommentDraft {
  body: string;
  /** Name as written → user id, for every person picked from the list. */
  picked: Readonly<Record<string, string>>;
}

const PREFIX = "hakerl:comment-draft:";

/** Where the browser keeps a draft: per user and task, and per comment while one is changed. */
export function commentDraftKey(userId: string, taskId: string, commentId?: string): string {
  return `${PREFIX}${userId}:${taskId}${commentId ? `:${commentId}` : ""}`;
}

/** The draft kept under `key`, or null. A browser without storage has none. */
export function readCommentDraft(key: string | undefined): CommentDraft | null {
  if (!key) return null;
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    if (typeof value !== "object" || value === null) return null;
    const { body, picked } = value as { body?: unknown; picked?: unknown };
    if (typeof body !== "string") return null;
    const names =
      typeof picked === "object" && picked !== null
        ? Object.entries(picked).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          )
        : [];
    return { body, picked: Object.fromEntries(names) };
  } catch {
    return null;
  }
}

/** Keeps the draft under `key`; null takes it away. */
export function writeCommentDraft(key: string | undefined, draft: CommentDraft | null): void {
  if (!key) return;
  try {
    if (draft) window.localStorage.setItem(key, JSON.stringify(draft));
    else window.localStorage.removeItem(key);
  } catch {
    // No storage, or it is full: the draft lives as long as the field does.
  }
}

/** Sign-out: nothing a user typed stays behind on a computer others use too. */
export function clearCommentDrafts(): void {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(PREFIX)) window.localStorage.removeItem(key);
    }
  } catch {
    // Nothing was kept.
  }
}
