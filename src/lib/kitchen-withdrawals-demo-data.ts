import type {
  KitchenWithdrawalItem,
  KitchenWithdrawalMovement,
} from "@/lib/kitchen-withdrawals-types";
import { buildKitchenWithdrawalBundle } from "@/lib/kitchen-withdrawals-utils";

const demoItems: KitchenWithdrawalItem[] = [
  { id: "demo-kitchen-rice", name: "أرز", unit: "كجم", active: true },
  { id: "demo-kitchen-oil", name: "زيت طعام", unit: "لتر", active: true },
  { id: "demo-kitchen-chicken", name: "فراخ", unit: "كجم", active: true },
];

const demoMovements: KitchenWithdrawalMovement[] = [
  {
    id: "demo-kitchen-in-rice",
    itemId: "demo-kitchen-rice",
    itemName: "أرز",
    unit: "كجم",
    direction: "in",
    movementDate: "2026-11-01",
    quantity: 50,
    unitPrice: 40,
    total: 2000,
    recipient: "",
    note: "رصيد افتتاحي تجريبي",
  },
  {
    id: "demo-kitchen-out-rice",
    itemId: "demo-kitchen-rice",
    itemName: "أرز",
    unit: "كجم",
    direction: "out",
    movementDate: "2026-11-06",
    quantity: 12,
    unitPrice: 40,
    total: 480,
    recipient: "مطبخ المركز",
    note: "سحب تجريبي",
  },
  {
    id: "demo-kitchen-in-oil",
    itemId: "demo-kitchen-oil",
    itemName: "زيت طعام",
    unit: "لتر",
    direction: "in",
    movementDate: "2026-11-02",
    quantity: 20,
    unitPrice: 60,
    total: 1200,
    recipient: "",
    note: "رصيد افتتاحي تجريبي",
  },
  {
    id: "demo-kitchen-out-oil",
    itemId: "demo-kitchen-oil",
    itemName: "زيت طعام",
    unit: "لتر",
    direction: "out",
    movementDate: "2026-11-08",
    quantity: 5,
    unitPrice: 60,
    total: 300,
    recipient: "مطبخ المركز",
    note: "",
  },
  {
    id: "demo-kitchen-in-chicken",
    itemId: "demo-kitchen-chicken",
    itemName: "فراخ",
    unit: "كجم",
    direction: "in",
    movementDate: "2026-11-03",
    quantity: 15,
    unitPrice: 120,
    total: 1800,
    recipient: "",
    note: "رصيد افتتاحي تجريبي",
  },
];

export const demoKitchenWithdrawals = buildKitchenWithdrawalBundle(
  demoItems,
  demoMovements,
);
