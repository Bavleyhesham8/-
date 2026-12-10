import assert from "node:assert/strict";
import test from "node:test";
import {
  buildKitchenWithdrawalBundle,
  kitchenMovementTotal,
  latestKitchenIncomingPrice,
  validateKitchenWithdrawalMovements,
} from "@/lib/kitchen-withdrawals-utils";
import type {
  KitchenWithdrawalItem,
  KitchenWithdrawalMovement,
} from "@/lib/kitchen-withdrawals-types";

const items: KitchenWithdrawalItem[] = [
  { id: "rice", name: "أرز", unit: "كجم", active: true },
  { id: "oil", name: "زيت", unit: "لتر", active: true },
];

function movement(
  patch: Partial<KitchenWithdrawalMovement> &
    Pick<KitchenWithdrawalMovement, "id" | "itemId" | "direction">,
): KitchenWithdrawalMovement {
  return {
    itemName: "",
    unit: "",
    movementDate: "2026-12-01",
    quantity: 1,
    unitPrice: 0,
    total: 0,
    note: "",
    recipient: "",
    ...patch,
  };
}

test("builds incoming, outgoing and stock value per item", () => {
  const bundle = buildKitchenWithdrawalBundle(items, [
    movement({
      id: "in-1",
      itemId: "rice",
      direction: "in",
      movementDate: "2026-12-01",
      quantity: 50,
      unitPrice: 40,
    }),
    movement({
      id: "out-1",
      itemId: "rice",
      direction: "out",
      movementDate: "2026-12-03",
      quantity: 12,
      unitPrice: 40,
    }),
    movement({
      id: "in-2",
      itemId: "oil",
      direction: "in",
      movementDate: "2026-12-02",
      quantity: 10,
      unitPrice: 60,
    }),
  ]);

  const rice = bundle.balances.find((balance) => balance.itemId === "rice");
  assert.equal(rice?.totalIn, 50);
  assert.equal(rice?.totalOut, 12);
  assert.equal(rice?.balance, 38);
  assert.equal(rice?.lastUnitPrice, 40);
  assert.equal(rice?.stockValue, 1520);
  assert.equal(bundle.movements.find((row) => row.id === "out-1")?.total, 480);
});

test("derives an outgoing price from the incoming price valid on its date", () => {
  const bundle = buildKitchenWithdrawalBundle(items, [
    movement({
      id: "in-old",
      itemId: "rice",
      direction: "in",
      movementDate: "2026-12-01",
      quantity: 20,
      unitPrice: 30,
    }),
    movement({
      id: "out-before-new-price",
      itemId: "rice",
      direction: "out",
      movementDate: "2026-12-03",
      quantity: 5,
      unitPrice: 0,
    }),
    movement({
      id: "in-new",
      itemId: "rice",
      direction: "in",
      movementDate: "2026-12-05",
      quantity: 10,
      unitPrice: 45,
    }),
  ]);

  const outgoing = bundle.movements.find(
    (row) => row.id === "out-before-new-price",
  );
  assert.equal(outgoing?.unitPrice, 30);
  assert.equal(outgoing?.total, 150);
});

test("uses the incoming price valid on the outgoing date", () => {
  const movements = [
    movement({
      id: "in-old",
      itemId: "rice",
      direction: "in",
      movementDate: "2026-12-01",
      quantity: 10,
      unitPrice: 30,
    }),
    movement({
      id: "in-new",
      itemId: "rice",
      direction: "in",
      movementDate: "2026-12-05",
      quantity: 10,
      unitPrice: 45,
    }),
  ];
  assert.equal(
    latestKitchenIncomingPrice(movements, "rice", "2026-12-03"),
    30,
  );
  assert.equal(
    latestKitchenIncomingPrice(movements, "rice", "2026-12-05"),
    45,
  );
  assert.equal(latestKitchenIncomingPrice(movements, "rice"), 45);
});

test("prevents an outgoing movement from exceeding the available balance", () => {
  const result = validateKitchenWithdrawalMovements(items, [
    movement({
      id: "in-1",
      itemId: "rice",
      direction: "in",
      movementDate: "2026-12-01",
      quantity: 5,
      unitPrice: 40,
    }),
    movement({
      id: "out-1",
      itemId: "rice",
      direction: "out",
      movementDate: "2026-12-02",
      quantity: 6,
      unitPrice: 40,
    }),
  ]);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /أكبر من الرصيد/);
});

test("validates same-day movements by creation time, not row ids", () => {
  const result = validateKitchenWithdrawalMovements(items, [
    movement({
      id: "a-in-1",
      itemId: "rice",
      direction: "in",
      movementDate: "2026-12-01",
      quantity: 10,
      unitPrice: 40,
      createdAt: "2026-12-01T09:00:00.000Z",
    }),
    movement({
      id: "z-out-1",
      itemId: "rice",
      direction: "out",
      movementDate: "2026-12-01",
      quantity: 15,
      unitPrice: 40,
      createdAt: "2026-12-01T11:00:00.000Z",
    }),
    movement({
      id: "b-in-2",
      itemId: "rice",
      direction: "in",
      movementDate: "2026-12-01",
      quantity: 10,
      unitPrice: 40,
      createdAt: "2026-12-01T12:00:00.000Z",
    }),
  ]);
  assert.equal(result.ok, false);
});

test("allows spending after a later incoming even when rows are unsorted", () => {
  const result = validateKitchenWithdrawalMovements(items, [
    movement({
      id: "out-1",
      itemId: "rice",
      direction: "out",
      movementDate: "2026-12-10",
      quantity: 8,
      unitPrice: 40,
    }),
    movement({
      id: "in-1",
      itemId: "rice",
      direction: "in",
      movementDate: "2026-12-02",
      quantity: 5,
      unitPrice: 40,
    }),
    movement({
      id: "in-2",
      itemId: "rice",
      direction: "in",
      movementDate: "2026-12-08",
      quantity: 5,
      unitPrice: 42,
    }),
  ]);
  assert.equal(result.ok, true);
});

test("rounds money and quantity without floating point noise", () => {
  assert.equal(kitchenMovementTotal("in", 3, 12.345), 37.04);
  assert.equal(kitchenMovementTotal("out", 1.1, 2.2), 2.42);
});
