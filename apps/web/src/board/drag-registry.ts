/**
 * What is being dragged right now, by project (or "my-day"), for real time (D6): while a card
 * is in the hand, its board is not loaded again, and the list jumps under nobody's fingers.
 * The live updates wait and load once the card is down.
 */
const dragged = new Map<string, number>();
const listeners = new Set<() => void>();

/** A drag on this board began. */
export function dragStarted(board: string): void {
  dragged.set(board, (dragged.get(board) ?? 0) + 1);
}

/** A drag on this board ended, dropped or cancelled. */
export function dragEnded(board: string): void {
  const left = (dragged.get(board) ?? 1) - 1;
  if (left > 0) dragged.set(board, left);
  else dragged.delete(board);
  for (const listener of [...listeners]) listener();
}

/** Whether a card of this board is in the hand. */
export function isDragging(board: string): boolean {
  return dragged.has(board);
}

/** Called after every end of a drag; returns the way to stop listening. */
export function onDragEnded(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether a card of any board is in the hand. */
export function isDraggingAny(): boolean {
  return dragged.size > 0;
}
