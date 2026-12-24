import type { BoardInfo, TaskSummary } from "@hakerl/shared";

/** The cards of each column, by column id: the ids of the tasks, top to bottom. */
export type Lanes = Readonly<Record<string, readonly string[]>>;

/** The lanes of a board as the server stores them. Every column has a lane, also an empty one. */
export function lanesOf(board: BoardInfo): Lanes {
  const lanes: Record<string, string[]> = {};
  for (const column of board.columns) lanes[column.id] = [];
  const ordered = [...board.tasks].sort(
    (a, b) => a.position - b.position || a.id.localeCompare(b.id),
  );
  for (const task of ordered) lanes[task.columnId]?.push(task.id);
  return lanes;
}

/** The column a card lies in; a column id names itself (an empty column as a drop target). */
export function laneOf(lanes: Lanes, id: string): string | undefined {
  if (id in lanes) return id;
  return Object.keys(lanes).find((column) => lanes[column]?.includes(id));
}

/**
 * Moves a card to another lane while it is dragged: in front of the card it hovers over, or
 * to the end when it hovers over the column itself.
 */
export function moveAcross(lanes: Lanes, cardId: string, overId: string): Lanes {
  const from = laneOf(lanes, cardId);
  const to = laneOf(lanes, overId);
  if (!from || !to || from === to) return lanes;
  const target = [...(lanes[to] ?? [])];
  const at = overId === to ? target.length : target.indexOf(overId);
  target.splice(at < 0 ? target.length : at, 0, cardId);
  return {
    ...lanes,
    [from]: (lanes[from] ?? []).filter((id) => id !== cardId),
    [to]: target,
  };
}

/** Moves a card within its lane to the place of another card of that lane. */
export function moveWithin(lanes: Lanes, cardId: string, overId: string): Lanes {
  const lane = laneOf(lanes, cardId);
  if (!lane || laneOf(lanes, overId) !== lane || overId === lane || overId === cardId) return lanes;
  const ids = [...(lanes[lane] ?? [])];
  const from = ids.indexOf(cardId);
  const to = ids.indexOf(overId);
  if (from < 0 || to < 0) return lanes;
  ids.splice(to, 0, ...ids.splice(from, 1));
  return { ...lanes, [lane]: ids };
}

/**
 * A board with its tasks placed as the lanes say: what the server will answer after a move.
 * A card that went into the done column is done, one that left it is open again (C11,
 * spec 4.4); between other columns the state stays.
 */
export function withLanes(board: BoardInfo, lanes: Lanes): BoardInfo {
  const place = new Map<string, { columnId: string; position: number }>();
  for (const [columnId, ids] of Object.entries(lanes)) {
    ids.forEach((id, position) => place.set(id, { columnId, position }));
  }
  const doneColumn = board.columns.find((column) => column.done)?.id;
  return {
    ...board,
    tasks: board.tasks.map((task): TaskSummary => {
      const to = place.get(task.id);
      if (!to) return task;
      const changedColumn = to.columnId !== task.columnId;
      const done =
        changedColumn && doneColumn !== undefined
          ? to.columnId === doneColumn
            ? true
            : task.columnId === doneColumn
              ? false
              : task.done
          : task.done;
      return { ...task, ...to, done };
    }),
  };
}
