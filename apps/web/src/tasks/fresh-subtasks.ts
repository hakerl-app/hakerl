/**
 * Checklist items that were just added by "Schreddern" (K11). With effects they come into
 * their place when their row appears; each one only once.
 */
const fresh = new Set<string>();

export function markFresh(ids: readonly string[]): void {
  for (const id of ids) fresh.add(id);
}

/** Whether the item is new, and from now on not any more. */
export function takeFresh(id: string): boolean {
  return fresh.delete(id);
}
