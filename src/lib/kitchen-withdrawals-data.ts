import "server-only";

import { asc, eq } from "drizzle-orm";
import { getDatabase } from "@/db";
import {
  kitchenWithdrawalItems,
  kitchenWithdrawalMovements,
} from "@/db/schema";
import { requireScreenAccess } from "@/lib/auth-session";
import type { KitchenWithdrawalBundle } from "@/lib/kitchen-withdrawals-types";
import { buildKitchenWithdrawalBundle } from "@/lib/kitchen-withdrawals-utils";

/**
 * تحميل دفتر سحب المطبخ بالكامل. الأرصدة والقيم مشتقة من الحركات،
 * لذلك لا توجد أي أرقام مخزنة قابلة للانحراف عن السجل.
 */
export async function listKitchenWithdrawalsForCurrentUser(): Promise<KitchenWithdrawalBundle> {
  await requireScreenAccess("kitchen-withdrawals");
  const database = getDatabase();

  const [items, movements] = await Promise.all([
    database
      .select({
        id: kitchenWithdrawalItems.id,
        name: kitchenWithdrawalItems.name,
        unit: kitchenWithdrawalItems.unit,
        active: kitchenWithdrawalItems.active,
      })
      .from(kitchenWithdrawalItems)
      .orderBy(asc(kitchenWithdrawalItems.name)),
    database
      .select({
        id: kitchenWithdrawalMovements.id,
        itemId: kitchenWithdrawalMovements.itemId,
        itemName: kitchenWithdrawalItems.name,
        unit: kitchenWithdrawalItems.unit,
        direction: kitchenWithdrawalMovements.direction,
        movementDate: kitchenWithdrawalMovements.movementDate,
        quantity: kitchenWithdrawalMovements.quantity,
        unitPrice: kitchenWithdrawalMovements.unitPrice,
        recipient: kitchenWithdrawalMovements.recipient,
        note: kitchenWithdrawalMovements.note,
        createdAt: kitchenWithdrawalMovements.createdAt,
      })
      .from(kitchenWithdrawalMovements)
      .innerJoin(
        kitchenWithdrawalItems,
        eq(kitchenWithdrawalMovements.itemId, kitchenWithdrawalItems.id),
      )
      .orderBy(
        asc(kitchenWithdrawalMovements.movementDate),
        asc(kitchenWithdrawalMovements.createdAt),
      ),
  ]);

  return buildKitchenWithdrawalBundle(
    items,
    movements.map((movement) => ({
      ...movement,
      createdAt: movement.createdAt.toISOString(),
      total: 0,
    })),
  );
}
