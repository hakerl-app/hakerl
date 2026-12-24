/** What somebody was writing in a note (C19), and the version they started from. */
export interface NoteDraft {
  version: number;
  title: string;
  body: string;
}

/**
 * Drafts of notes that are not saved yet, by user and note. They live in the memory of the
 * page only: going to another page and back finds the text again, and nothing stays in the
 * browser after it. Reloading asks first (useBeforeUnload in the note).
 */
const drafts = new Map<string, NoteDraft>();

const keyOf = (userId: string, noteId: string) => `${userId}:${noteId}`;

export function draftOf(userId: string, noteId: string): NoteDraft | null {
  return drafts.get(keyOf(userId, noteId)) ?? null;
}

export function keepDraft(userId: string, noteId: string, draft: NoteDraft | null): void {
  if (draft) drafts.set(keyOf(userId, noteId), draft);
  else drafts.delete(keyOf(userId, noteId));
}
