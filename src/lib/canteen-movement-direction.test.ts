import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canteenMovementDate,
  canteenMovementDirection,
  canteenMovementQuantity,
} from "@/lib/canteen-movement-direction";

test("treats a real outgoing row as outgoing", () => {
  const movement = {
    incoming: null,
    incomingDate: null,
    outgoing: 4,
    outgoingDate: "2026-12-01",
  };
  assert.equal(canteenMovementDirection(movement), "out");
  assert.equal(canteenMovementQuantity(movement), 4);
  assert.equal(canteenMovementDate(movement), "2026-12-01");
});

test("does not treat an outgoing row with a zero incoming value as incoming", () => {
  const movement = {
    incoming: 0,
    incomingDate: null,
    outgoing: 7,
    outgoingDate: "2026-12-02",
  };
  assert.equal(canteenMovementDirection(movement), "out");
  assert.equal(canteenMovementQuantity(movement), 7);
  assert.equal(canteenMovementDate(movement), "2026-12-02");
});

test("treats a real incoming row as incoming", () => {
  const movement = {
    incoming: 12,
    incomingDate: "2026-12-01",
    outgoing: 0,
    outgoingDate: null,
  };
  assert.equal(canteenMovementDirection(movement), "in");
  assert.equal(canteenMovementQuantity(movement), 12);
  assert.equal(canteenMovementDate(movement), "2026-12-01");
});

test("prefers the side with a recorded date when both quantities exist", () => {
  const movement = {
    incoming: 5,
    incomingDate: "2026-12-01",
    outgoing: 3,
    outgoingDate: null,
  };
  assert.equal(canteenMovementDirection(movement), "in");
  assert.equal(canteenMovementQuantity(movement), 5);
});
