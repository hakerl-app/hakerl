/** What names a person in a stored value: emptied together with the id. */
const PERSONAL = ["name", "initials", "email"] as const;

/** A reference to the account: its id, or a share of it as "<id>:EDIT" (audit log). */
const refersTo = (value: unknown, userId: string) =>
  typeof value === "string" &&
  (value === userId ||
    (value.startsWith(`${userId}:`) && /^[A-Z_]+$/.test(value.slice(userId.length + 1))));

/**
 * Takes a deleted account out of a stored JSON value (I6): a reference to it becomes empty.
 * An object that is the person ({ id, name, … }) keeps its place with id, name, initials and
 * e-mail null, so the history still says that somebody was responsible ("Gelöschtes Konto");
 * a reference in a list (the id, or a share as "<id>:EDIT") goes away, any other reference
 * becomes null. A text that only mentions the id, such as a link to a board filtered by the
 * person, keeps its text without the id. Everything else stays as it is.
 */
export function scrubAccount(value: unknown, userId: string): unknown {
  if (refersTo(value, userId)) return null;
  if (typeof value === "string") return value.replaceAll(userId, "");
  if (Array.isArray(value)) {
    return value
      .filter((entry) => !refersTo(entry, userId))
      .map((entry) => scrubAccount(entry, userId));
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([key, entry]) => [key, scrubAccount(entry, userId)] as const,
    );
    const result = Object.fromEntries(entries);
    // The person itself: what names it goes, too.
    if ((value as Record<string, unknown>)["id"] === userId) {
      for (const key of PERSONAL) if (key in result) result[key] = null;
    }
    return result;
  }
  return value;
}

/** Whether a stored JSON value still mentions the account at all. */
export function mentions(value: unknown, userId: string): boolean {
  return JSON.stringify(value ?? null).includes(userId);
}
