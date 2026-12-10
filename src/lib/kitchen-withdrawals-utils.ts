import type {
  KitchenWithdrawalBalance,
  KitchenWithdrawalBundle,
  KitchenWithdrawalDirection,
  KitchenWithdrawalItem,
  KitchenWithdrawalMovement,
} from "@/lib/kitchen-withdrawals-types";

const QUANTITY_EPSILON = 0.000001;

export function roundKitchenQuantity(value: number) {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

export function roundKitchenMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function kitchenMovementTotal(
  direction: KitchenWithdrawalDirection,
  quantity: number,
  unitPrice: number,
) {
  if (direction === "out") return roundKitchenMoney(quantity * unitPrice);
  return roundKitchenMoney(quantity * unitPrice);
}

export function sortKitchenMovements(
  movements: readonly KitchenWithdrawalMovement[],
) {
  return [...movements].sort((left, right) => {
    const dateCompare = left.movementDate.localeCompare(right.movementDate);
    if (dateCompare !== 0) return dateCompare;
    const createdCompare = (left.createdAt ?? "").localeCompare(
      right.createdAt ?? "",
    );
    if (createdCompare !== 0) return createdCompare;
    return left.id.localeCompare(right.id);
  });
}

/**
 * يحسب آخر سعر وارد للصنف. عند تمرير تاريخ صرف نأخذ آخر وارد في هذا
 * التاريخ أو قبله، حتى يكون سعر المنصرف منطقيًا مع تاريخ الحركة.
 */
export function latestKitchenIncomingPrice(
  movements: readonly KitchenWithdrawalMovement[],
  itemId: string,
  onOrBeforeDate?: string,
) {
  const incoming = sortKitchenMovements(movements).filter(
    (movement) =>
      movement.itemId === itemId &&
      movement.direction === "in" &&
      (!onOrBeforeDate || movement.movementDate <= onOrBeforeDate),
  );
  return incoming.at(-1)?.unitPrice ?? null;
}

export function kitchenItemBalance(
  movements: readonly KitchenWithdrawalMovement[],
  itemId: string,
) {
  return roundKitchenQuantity(
    movements
      .filter((movement) => movement.itemId === itemId)
      .reduce(
        (balance, movement) =>
          balance +
          (movement.direction === "in"
            ? movement.quantity
            : -movement.quantity),
        0,
      ),
  );
}

/**
 * يبني ملخص الأصناف والحركات. لا يعتمد على أي رصيد محفوظ، لذلك يظل صحيحًا
 * بعد تعديل أو حذف أي حركة قديمة.
 */
export function buildKitchenWithdrawalBundle(
  items: readonly KitchenWithdrawalItem[],
  movements: readonly KitchenWithdrawalMovement[],
): KitchenWithdrawalBundle {
  const sortedItems = [...items].sort((left, right) =>
    left.name.localeCompare(right.name, "ar"),
  );
  const itemById = new Map(sortedItems.map((item) => [item.id, item]));

  const normalizedMovements = sortKitchenMovements(movements).map(
    (movement) => {
      const item = itemById.get(movement.itemId);
      const unitPrice =
        movement.direction === "out" && movement.unitPrice <= 0
          ? (latestKitchenIncomingPrice(
              movements,
              movement.itemId,
              movement.movementDate,
            ) ?? 0)
          : movement.unitPrice;
      return {
        ...movement,
        itemName: item?.name ?? movement.itemName,
        unit: item?.unit ?? movement.unit,
        unitPrice,
        total: kitchenMovementTotal(
          movement.direction,
          movement.quantity,
          unitPrice,
        ),
      };
    },
  );

  const balances: KitchenWithdrawalBalance[] = sortedItems.map((item) => {
    const itemMovements = normalizedMovements.filter(
      (movement) => movement.itemId === item.id,
    );
    const totalIn = roundKitchenQuantity(
      itemMovements
        .filter((movement) => movement.direction === "in")
        .reduce((sum, movement) => sum + movement.quantity, 0),
    );
    const totalOut = roundKitchenQuantity(
      itemMovements
        .filter((movement) => movement.direction === "out")
        .reduce((sum, movement) => sum + movement.quantity, 0),
    );
    const balance = roundKitchenQuantity(totalIn - totalOut);
    const lastUnitPrice =
      [...itemMovements]
        .reverse()
        .find((movement) => movement.direction === "in")?.unitPrice ?? 0;
    return {
      itemId: item.id,
      name: item.name,
      unit: item.unit,
      totalIn,
      totalOut,
      balance,
      lastUnitPrice,
      stockValue: roundKitchenMoney(balance * lastUnitPrice),
      lastMovementDate: itemMovements.at(-1)?.movementDate ?? "",
    };
  });

  return {
    items: sortedItems,
    movements: normalizedMovements,
    balances,
  };
}

/**
 * يتحقق من أن كل حركة منصرف لها رصيد كافٍ في تاريخها، حتى لو كانت الحركات
 * غير مرتبة في قاعدة البيانات. يُستخدم قبل الحفظ والتعديل والحذف.
 */
export function validateKitchenWithdrawalMovements(
  items: readonly KitchenWithdrawalItem[],
  movements: readonly KitchenWithdrawalMovement[],
):
  | { ok: true }
  | { ok: false; error: string } {
  const itemById = new Map(items.map((item) => [item.id, item]));
  for (const movement of movements) {
    if (!itemById.has(movement.itemId)) {
      return {
        ok: false,
        error: "إحدى الحركات مرتبطة بصنف غير موجود. حدّث الصفحة ثم حاول مرة أخرى.",
      };
    }
  }

  for (const item of items) {
    const itemMovements = sortKitchenMovements(
      movements.filter((movement) => movement.itemId === item.id),
    );
    let balance = 0;
    for (const movement of itemMovements) {
      if (movement.direction === "in") {
        balance += movement.quantity;
        continue;
      }
      if (balance + QUANTITY_EPSILON < movement.quantity) {
        return {
          ok: false,
          error: `الكمية المنصرفة من «${item.name}» أكبر من الرصيد المتاح في ${movement.movementDate}.`,
        };
      }
      balance -= movement.quantity;
    }
  }

  return { ok: true };
}

export function kitchenMovementUnitPriceForOut(
  movements: readonly KitchenWithdrawalMovement[],
  itemId: string,
  movementDate: string,
) {
  return latestKitchenIncomingPrice(movements, itemId, movementDate);
}
