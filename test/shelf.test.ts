// Run with `npm test` (Node's built-in runner, TypeScript types stripped).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mergeOrder, parseIdList, positionChanges } from "../app/lib/shelf.ts";

describe("parseIdList", () => {
  it("accepts a JSON array of distinct integer ids", () => {
    assert.deepEqual(parseIdList("[3,1,2]"), [3, 1, 2]);
    assert.deepEqual(parseIdList("[]"), []);
  });

  it("rejects malformed or non-integer input instead of throwing", () => {
    for (const raw of [null, undefined, "", "not json", "{}", '"1"', "[1.5]", '["1"]', "[null]", "[1e400]"]) {
      assert.equal(parseIdList(raw), null, String(raw));
    }
  });

  it("rejects duplicate ids", () => {
    assert.equal(parseIdList("[1,2,1]"), null);
  });
});

describe("mergeOrder", () => {
  it("uses the requested order when it matches the open beans", () => {
    assert.deepEqual(mergeOrder([1, 2, 3], [3, 1, 2]), [3, 1, 2]);
  });

  it("drops ids that are no longer open", () => {
    assert.deepEqual(mergeOrder([1, 3], [3, 2, 1]), [3, 1]);
  });

  it("keeps beans the client didn't know about after the requested ones, in shelf order", () => {
    assert.deepEqual(mergeOrder([1, 2, 5, 3, 4], [3, 1, 2]), [3, 1, 2, 5, 4]);
  });

  it("returns the current order for an empty request", () => {
    assert.deepEqual(mergeOrder([2, 1], []), [2, 1]);
  });
});

describe("positionChanges", () => {
  const rows = (...pairs: [number, number | null][]) =>
    pairs.map(([id, position]) => ({ id, position }));

  it("writes only the rows whose position moves", () => {
    // moving 3 to the front shifts 1 and 2; 4 stays at index 3
    assert.deepEqual(positionChanges(rows([1, 0], [2, 1], [3, 2], [4, 3]), [3, 1, 2, 4]), [
      { id: 3, position: 0 },
      { id: 1, position: 1 },
      { id: 2, position: 2 },
    ]);
  });

  it("writes nothing when the order is unchanged", () => {
    assert.deepEqual(positionChanges(rows([1, 0], [2, 1]), [1, 2]), []);
  });

  it("compacts migrated or null positions the first time", () => {
    assert.deepEqual(positionChanges(rows([1, 1], [2, null]), [1, 2]), [
      { id: 1, position: 0 },
      { id: 2, position: 1 },
    ]);
  });
});
