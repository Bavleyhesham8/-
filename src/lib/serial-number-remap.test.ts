import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildRemainingSerialNumberMap,
  buildSerialNumberMap,
  remapSerialNumber,
} from "@/lib/serial-number-remap";

test("remaps serial numbers using the server change list", () => {
  const map = buildSerialNumberMap([
    { from: 3, to: 2 },
    { from: 5, to: 3 },
  ]);
  assert.equal(remapSerialNumber(1, map), 1);
  assert.equal(remapSerialNumber(3, map), 2);
  assert.equal(remapSerialNumber(5, map), 3);
});

test("compacts remaining serial numbers to one through count", () => {
  const map = buildRemainingSerialNumberMap([2, 5, 8]);
  assert.deepEqual(
    [...map.entries()].sort((left, right) => left[0] - right[0]),
    [
      [2, 1],
      [5, 2],
      [8, 3],
    ],
  );
});

test("keeps already compact serial numbers unchanged", () => {
  const map = buildRemainingSerialNumberMap([1, 2, 3]);
  assert.equal(map.size, 0);
  assert.equal(remapSerialNumber(2, map), 2);
});
