import type { UserSummary } from "@hakerl/shared";

/** The "@…" the user is typing right before the cursor, if any. */
export interface MentionQuery {
  /** Index of the "@" in the text. */
  readonly start: number;
  /** What follows the "@" up to the cursor. */
  readonly query: string;
}

/**
 * Finds the mention being typed. "@" counts only at the start of a word, so an e-mail address
 * is left alone. Example: mentionQuery("Hallo @ma", 9) → { start: 6, query: "ma" }
 */
export function mentionQuery(text: string, cursor: number): MentionQuery | null {
  const before = text.slice(0, cursor);
  const start = before.lastIndexOf("@");
  if (start < 0) return null;
  if (start > 0 && !/[\s(]/.test(before[start - 1] ?? "")) return null;
  const query = before.slice(start + 1);
  if (query.length > 40 || query.includes("\n")) return null;
  return { start, query };
}

/** People whose name, or a word of it, starts with what was typed. At most six. */
export function mentionSuggestions(
  people: readonly UserSummary[],
  query: string,
): readonly UserSummary[] {
  const typed = query.toLowerCase();
  return people
    .filter((person) => {
      const name = person.name.toLowerCase();
      return name.startsWith(typed) || name.split(/\s+/).some((word) => word.startsWith(typed));
    })
    .slice(0, 6);
}
