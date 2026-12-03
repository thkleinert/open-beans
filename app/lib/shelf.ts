// Pure helpers for ordering lists by drag and drop (beans on the shelf, recipe templates).

/** Parses a posted order: a JSON array of distinct integer ids. Anything else is null. */
export function parseIdList(raw: unknown): number[] | null {
  let ids: unknown;
  try {
    ids = JSON.parse(String(raw ?? ""));
  } catch {
    return null;
  }
  if (!Array.isArray(ids) || !ids.every((id) => Number.isSafeInteger(id))) return null;
  if (new Set(ids).size !== ids.length) return null;
  return ids as number[];
}

/**
 * The order to store, given the items in their current order and the order the client asked
 * for. Ids no longer in the list (archived or deleted since the page loaded) are dropped, and
 * items the client didn't know about (added in another tab) keep their place relative to each
 * other after the requested ones, so every item gets a distinct position.
 */
export function mergeOrder(currentIds: number[], requested: number[]): number[] {
  const known = new Set(currentIds);
  const ordered = requested.filter((id) => known.has(id));
  const placed = new Set(ordered);
  return [...ordered, ...currentIds.filter((id) => !placed.has(id))];
}

/**
 * The position updates that store the requested order (see mergeOrder): only the rows whose
 * position actually changes, so a drop writes a few rows rather than the whole list.
 */
export function positionChanges(
  current: { id: number; position: number | null }[],
  requested: number[],
): { id: number; position: number }[] {
  const was = new Map(current.map((row) => [row.id, row.position]));
  return mergeOrder(
    current.map((row) => row.id),
    requested,
  )
    .map((id, position) => ({ id, position }))
    .filter(({ id, position }) => was.get(id) !== position);
}
