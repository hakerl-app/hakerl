import type { NoteHit } from "./notes.js";
import type { ProjectInfo } from "./projects.js";
import type { ViewTask } from "./views.js";

// Search (G1, spec 4.6): full text over the title and description of tasks, their
// checklist items and comments, and the names of projects. Only what the user can see.

/** Where in a task the words were found. */
export const SEARCH_FIELDS = ["title", "description", "subtask", "comment"] as const;
export type SearchField = (typeof SEARCH_FIELDS)[number];

/** Shortest text that is searched for. */
export const SEARCH_MIN_LENGTH = 2;
/** Longest text the search accepts. */
export const SEARCH_MAX_LENGTH = 100;
/** Most tasks one search returns. */
export const SEARCH_LIMIT = 50;

/** Most notes one search returns (C19). */
export const SEARCH_NOTE_LIMIT = 20;

/** Marks around a found word in a snippet (characters from the private use area). */
export const SEARCH_MARK_START = "";
export const SEARCH_MARK_END = "";

export interface SearchHit {
  readonly task: ViewTask;
  /** Every place the words were found in, in the order of SEARCH_FIELDS. */
  readonly fields: readonly SearchField[];
  /**
   * A stretch of text around the first hit outside the title, with the found words between
   * SEARCH_MARK_START and SEARCH_MARK_END; null when only the title matched.
   */
  readonly snippet: { readonly field: Exclude<SearchField, "title">; readonly text: string } | null;
}

export interface SearchResult {
  /** The text that was searched for, trimmed. */
  readonly query: string;
  /** Projects and lists whose name contains the text. */
  readonly projects: readonly ProjectInfo[];
  readonly tasks: readonly SearchHit[];
  /** Notes (C19) with the text in their title or body, those with it in the title first. */
  readonly notes: readonly NoteHit[];
  /** True when there are more tasks than the ones returned. */
  readonly more: boolean;
}

/** Splits a snippet into stretches; `found` marks the words the search matched. */
export function splitSnippet(text: string): { text: string; found: boolean }[] {
  const parts: { text: string; found: boolean }[] = [];
  let rest = text;
  while (rest.length > 0) {
    const start = rest.indexOf(SEARCH_MARK_START);
    if (start < 0) {
      parts.push({ text: rest, found: false });
      break;
    }
    if (start > 0) parts.push({ text: rest.slice(0, start), found: false });
    const end = rest.indexOf(SEARCH_MARK_END, start + 1);
    const stop = end < 0 ? rest.length : end;
    parts.push({ text: rest.slice(start + 1, stop), found: true });
    rest = rest.slice(stop + 1);
  }
  return parts.filter((part) => part.text.length > 0);
}

/** Most parts of a search text that are looked for. */
export const SEARCH_MAX_TERMS = 8;

/**
 * The parts of a search text: what stands between spaces, at most eight. Each part must be
 * found somewhere in a task. Parts without a letter or digit ("-", "&") only separate; a text
 * that has nothing else is one part, taken as typed.
 * Example: searchTerms("Router - 24.12.2026") → ["Router", "24.12.2026"]
 */
export function searchTerms(text: string): string[] {
  const parts = text
    .normalize("NFC")
    .split(/\s+/u)
    .filter((part) => part.length > 0);
  const terms = parts.filter((part) => /[\p{L}\p{N}]/u.test(part));
  const kept = terms.length > 0 ? terms : parts.length > 0 ? [parts.join(" ")] : [];
  return kept.slice(0, SEARCH_MAX_TERMS).map((part) => part.slice(0, 60));
}

/**
 * The words of a search text: runs of letters and digits, at most eight. Everything else
 * (punctuation, operators of the search syntax) only separates words.
 * Example: searchWords("Router-Tausch (2026)!") → ["Router", "Tausch", "2026"]
 */
export function searchWords(text: string): string[] {
  return (text.normalize("NFC").match(/[\p{L}\p{N}]+/gu) ?? [])
    .map((word) => word.slice(0, 40))
    .slice(0, 8);
}
