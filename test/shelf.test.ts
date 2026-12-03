// Run with `npm test` (Node's built-in runner, TypeScript types stripped).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mergeShelfOrder, parseIdList } from "../app/lib/shelf.ts";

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

describe("mergeShelfOrder", () => {
  it("uses the requested order when it matches the open beans", () => {
    assert.deepEqual(mergeShelfOrder([1, 2, 3], [3, 1, 2]), [3, 1, 2]);
  });

  it("drops ids that are no longer open", () => {
    assert.deepEqual(mergeShelfOrder([1, 3], [3, 2, 1]), [3, 1]);
  });

  it("keeps beans the client didn't know about after the requested ones, in shelf order", () => {
    assert.deepEqual(mergeShelfOrder([1, 2, 5, 3, 4], [3, 1, 2]), [3, 1, 2, 5, 4]);
  });

  it("returns the current order for an empty request", () => {
    assert.deepEqual(mergeShelfOrder([2, 1], []), [2, 1]);
  });
});
