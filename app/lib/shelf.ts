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
