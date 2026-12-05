import assert from "node:assert/strict";
import { test } from "node:test";
import { canteenLedgerBalanceUpdate } from "@/lib/canteen-ledger-balance";

test("normalizes a legacy outgoing row that stores zero in the incoming side", () => {
  const update = canteenLedgerBalanceUpdate(
    {
      incoming: 0,
      incomingDate: null,
      outgoing: 7,
      outgoingDate: "2026-12-02",
      balance: 12,
    },
    5,
  );

  assert.deepEqual(update, {
    balance: 5,
    incoming: null,
    incomingDate: null,
    outgoing: 7,
    outgoingDate: "2026-12-02",
  });
});

test("normalizes a legacy incoming row that stores zero in the outgoing side", () => {
  const update = canteenLedgerBalanceUpdate(
    {
      incoming: 12,
      incomingDate: "2026-12-01",
      outgoing: 0,
      outgoingDate: null,
      balance: 12,
    },
    12,
  );

  assert.deepEqual(update, {
    balance: 12,
    incoming: 12,
    incomingDate: "2026-12-01",
    outgoing: null,
    outgoingDate: null,
  });
});

test("reduces a row with both quantities to its net incoming side and flags it", () => {
  const update = canteenLedgerBalanceUpdate(
    {
      incoming: 5,
      incomingDate: "2026-12-01",
      outgoing: 3,
      outgoingDate: "2026-12-02",
      balance: 2,
    },
    2,
  );

  assert.deepEqual(update, {
    balance: 2,
    incoming: 2,
    incomingDate: "2026-12-01",
    outgoing: null,
    outgoingDate: null,
    needsReview: true,
  });
});

test("reduces a row with both quantities to its net outgoing side and flags it", () => {
  const update = canteenLedgerBalanceUpdate(
    {
      incoming: 2,
      incomingDate: "2026-12-01",
      outgoing: 6,
      outgoingDate: "2026-12-02",
      balance: 0,
    },
    0,
  );

  assert.deepEqual(update, {
    balance: 0,
    incoming: null,
    incomingDate: null,
    outgoing: 4,
    outgoingDate: "2026-12-02",
    needsReview: true,
  });
});

test("leaves an equal two-sided row untouched because it cannot be represented", () => {
  assert.equal(
    canteenLedgerBalanceUpdate(
      {
        incoming: 4,
        incomingDate: "2026-12-01",
        outgoing: 4,
        outgoingDate: "2026-12-02",
        balance: 0,
      },
      0,
    ),
    null,
  );
});

test("does not produce an update for a row without a positive quantity", () => {
  assert.equal(
    canteenLedgerBalanceUpdate(
      {
        incoming: null,
        incomingDate: null,
        outgoing: null,
        outgoingDate: null,
        balance: 0,
      },
      0,
    ),
    null,
  );
});
