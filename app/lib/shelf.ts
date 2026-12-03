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
 * The shelf order to store, given the open beans in their current order and the order the
 * client asked for. Ids that aren't open (archived or deleted since the page loaded) are
 * dropped, and open beans the client didn't know about (added in another tab) keep their
 * place relative to each other after the requested ones, so every open bean gets a distinct
 * position.
 */
export function mergeShelfOrder(currentIds: number[], requested: number[]): number[] {
  const open = new Set(currentIds);
  const ordered = requested.filter((id) => open.has(id));
  const placed = new Set(ordered);
  return [...ordered, ...currentIds.filter((id) => !placed.has(id))];
}
