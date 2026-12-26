"use server";

import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db";
import {
  kitchenWithdrawalItems,
  kitchenWithdrawalMovements,
} from "@/db/schema";
import { requireStaffPermission } from "@/lib/auth-session";
import { recordAuditEvent } from "@/lib/audit-log";
import type { KitchenWithdrawalBundle } from "@/lib/kitchen-withdrawals-types";
import { listKitchenWithdrawalsForCurrentUser } from "@/lib/kitchen-withdrawals-data";
import {
  validateKitchenWithdrawalMovements,
} from "@/lib/kitchen-withdrawals-utils";

const idSchema = z.string().uuid();
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return (
      Number.isFinite(parsed.getTime()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  });

const itemSchema = z.object({
  name: z.string().trim().min(1).max(160),
  unit: z.string().trim().min(1).max(40),
  active: z.boolean().optional(),
});

const movementSchema = z.object({
  itemId: idSchema,
  direction: z.enum(["in", "out"]),
  quantity: z.number().finite().positive().max(1_000_000_000),
  movementDate: dateSchema,
  unitPrice: z.number().finite().nonnegative().max(1_000_000_000).default(0),
  recipient: z.string().trim().max(160).default(""),
  note: z.string().trim().max(500).default(""),
});

const movementUpdateSchema = movementSchema.extend({ id: idSchema });

type Transaction = Parameters<
  Parameters<ReturnType<typeof getDatabase>["transaction"]>[0]
>[0];

async function loadItemForUpdate(transaction: Transaction, itemId: string) {
  const [item] = await transaction
    .select({
      id: kitchenWithdrawalItems.id,
      name: kitchenWithdrawalItems.name,
      unit: kitchenWithdrawalItems.unit,
      active: kitchenWithdrawalItems.active,
    })
    .from(kitchenWithdrawalItems)
    .where(eq(kitchenWithdrawalItems.id, itemId))
    .limit(1)
    .for("update");
  return item ?? null;
}

async function loadMovementsForItems(
  transaction: Transaction,
  itemIds: readonly string[],
) {
  if (!itemIds.length) return [];
  const uniqueIds = [...new Set(itemIds)];
  const rows = await transaction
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
    .where(inArray(kitchenWithdrawalMovements.itemId, uniqueIds));
  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    total: 0,
  }));
}

export async function saveKitchenWithdrawalItemAction(
  idInput: string | null,
  input: unknown,
): Promise<
  | {
      ok: true;
      item: { id: string; name: string; unit: string; active: boolean };
      bundle: KitchenWithdrawalBundle;
    }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageKitchenWithdrawals");
  const parsed = itemSchema.safeParse(input);
  const id = idInput ? idSchema.safeParse(idInput) : null;
  if (!parsed.success || (idInput && !id?.success)) {
    return { ok: false, error: "أدخل اسم الصنف ووحدة القياس بشكل صحيح." };
  }

  const name = parsed.data.name.normalize("NFC");
  const unit = parsed.data.unit.normalize("NFC");
  const database = getDatabase();
  const [duplicate] = await database
    .select({ id: kitchenWithdrawalItems.id })
    .from(kitchenWithdrawalItems)
    .where(
      id?.success
        ? and(
            eq(kitchenWithdrawalItems.name, name),
            ne(kitchenWithdrawalItems.id, id.data),
          )
        : eq(kitchenWithdrawalItems.name, name),
    )
    .limit(1);
  if (duplicate) {
    return { ok: false, error: "يوجد صنف بهذا الاسم في سحب المطبخ." };
  }

  const [item] = id?.success
    ? await database
        .update(kitchenWithdrawalItems)
        .set({
          name,
          unit,
          ...(parsed.data.active === undefined
            ? {}
            : { active: parsed.data.active }),
          updatedAt: new Date(),
        })
        .where(eq(kitchenWithdrawalItems.id, id.data))
        .returning({
          id: kitchenWithdrawalItems.id,
          name: kitchenWithdrawalItems.name,
          unit: kitchenWithdrawalItems.unit,
          active: kitchenWithdrawalItems.active,
        })
    : await database
        .insert(kitchenWithdrawalItems)
        .values({ name, unit, active: parsed.data.active ?? true })
        .returning({
          id: kitchenWithdrawalItems.id,
          name: kitchenWithdrawalItems.name,
          unit: kitchenWithdrawalItems.unit,
          active: kitchenWithdrawalItems.active,
        });

  if (!item) return { ok: false, error: "لم يتم العثور على الصنف." };
  const [bundle] = await Promise.all([
    listKitchenWithdrawalsForCurrentUser(),
    recordAuditEvent({
      actorUserId: session.user.id,
      action: id?.success ? "update" : "create",
      entity: "kitchenWithdrawalItems",
      entityId: item.id,
      metadata: { fields: "name,unit" },
    }),
  ]);
  return { ok: true, item, bundle };
}

export async function setKitchenWithdrawalItemActiveAction(
  idInput: string,
  activeInput: boolean,
): Promise<
  | {
      ok: true;
      item: { id: string; name: string; unit: string; active: boolean };
      bundle: KitchenWithdrawalBundle;
    }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageKitchenWithdrawals");
  const id = idSchema.safeParse(idInput);
  const active = z.boolean().safeParse(activeInput);
  if (!id.success || !active.success) {
    return { ok: false, error: "بيانات الصنف غير صالحة." };
  }

  const [item] = await getDatabase()
    .update(kitchenWithdrawalItems)
    .set({ active: active.data, updatedAt: new Date() })
    .where(eq(kitchenWithdrawalItems.id, id.data))
    .returning({
      id: kitchenWithdrawalItems.id,
      name: kitchenWithdrawalItems.name,
      unit: kitchenWithdrawalItems.unit,
      active: kitchenWithdrawalItems.active,
    });
  if (!item) return { ok: false, error: "لم يتم العثور على الصنف." };
  const [bundle] = await Promise.all([
    listKitchenWithdrawalsForCurrentUser(),
    recordAuditEvent({
      actorUserId: session.user.id,
      action: "update",
      entity: "kitchenWithdrawalItems",
      entityId: item.id,
      metadata: { fields: "active" },
    }),
  ]);
  return { ok: true, item, bundle };
}

export async function deleteKitchenWithdrawalItemAction(
  idInput: string,
): Promise<
  { ok: true; bundle: KitchenWithdrawalBundle } | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageKitchenWithdrawals");
  const id = idSchema.safeParse(idInput);
  if (!id.success) {
    return { ok: false, error: "معرّف الصنف غير صالح." };
  }

  const database = getDatabase();
  const result = await database.transaction(async (transaction) => {
    const [item] = await transaction
      .select({ id: kitchenWithdrawalItems.id })
      .from(kitchenWithdrawalItems)
      .where(eq(kitchenWithdrawalItems.id, id.data))
      .limit(1)
      .for("update");
    if (!item) return { error: "لم يتم العثور على الصنف." } as const;

    const [movement] = await transaction
      .select({ id: kitchenWithdrawalMovements.id })
      .from(kitchenWithdrawalMovements)
      .where(eq(kitchenWithdrawalMovements.itemId, id.data))
      .limit(1);
    if (movement) {
      return {
        error: "لا يمكن حذف صنف له حركات مسجلة. أوقفه بدلًا من الحذف.",
      } as const;
    }

    await transaction
      .delete(kitchenWithdrawalItems)
      .where(eq(kitchenWithdrawalItems.id, id.data));
    return { deleted: true } as const;
  });

  if ("error" in result && result.error) {
    return { ok: false, error: result.error };
  }
  const [bundle] = await Promise.all([
    listKitchenWithdrawalsForCurrentUser(),
    recordAuditEvent({
      actorUserId: session.user.id,
      action: "delete",
      entity: "kitchenWithdrawalItems",
      entityId: id.data,
    }),
  ]);
  return { ok: true, bundle };
}

export async function recordKitchenWithdrawalMovementAction(
  input: unknown,
): Promise<
  { ok: true; bundle: KitchenWithdrawalBundle } | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageKitchenWithdrawals");
  const parsed = movementSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "راجع الصنف ونوع الحركة والكمية والتاريخ." };
  }

  const database = getDatabase();
  const result = await database.transaction(async (transaction) => {
    const item = await loadItemForUpdate(transaction, parsed.data.itemId);
    if (!item || !item.active) {
      return { error: "لم يتم العثور على الصنف أو أنه غير نشط." } as const;
    }

    if (parsed.data.direction === "out") {
      const existing = await loadMovementsForItems(transaction, [item.id]);
      const candidate = {
        // معرّف مؤقت يرتب بعد حركات اليوم نفسه عند فحص التسلسل.
        id: "zzzz-candidate",
        itemId: item.id,
        itemName: item.name,
        unit: item.unit,
        direction: parsed.data.direction,
        movementDate: parsed.data.movementDate,
        quantity: parsed.data.quantity,
        unitPrice: 0,
        recipient: parsed.data.recipient,
        note: parsed.data.note,
        // الحركة الجديدة تأخذ ترتيبها بعد حركات اليوم نفسها في السجل.
        createdAt: new Date().toISOString(),
        total: 0,
      };
      const validation = validateKitchenWithdrawalMovements(
        [item],
        [...existing, candidate],
      );
      if (!validation.ok) return { error: validation.error } as const;
    }

    await transaction.insert(kitchenWithdrawalMovements).values({
      itemId: item.id,
      direction: parsed.data.direction,
      movementDate: parsed.data.movementDate,
      quantity: parsed.data.quantity,
      // المنصرف لا يحتفظ بسعر؛ قيمته تُشتق من آخر سعر وارد في تاريخه.
      unitPrice: parsed.data.direction === "in" ? parsed.data.unitPrice : 0,
      recipient: parsed.data.recipient,
      note: parsed.data.note,
      createdBy: session.user.id,
    });
    return { created: true } as const;
  });

  if ("error" in result && result.error) {
    return { ok: false, error: result.error };
  }
  const [bundle] = await Promise.all([
    listKitchenWithdrawalsForCurrentUser(),
    recordAuditEvent({
      actorUserId: session.user.id,
      action: "create",
      entity: "kitchenWithdrawalMovements",
      metadata: {
        fields: "itemId,direction,quantity,movementDate,unitPrice",
      },
    }),
  ]);
  return { ok: true, bundle };
}

export async function updateKitchenWithdrawalMovementAction(
  input: unknown,
): Promise<
  { ok: true; bundle: KitchenWithdrawalBundle } | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageKitchenWithdrawals");
  const parsed = movementUpdateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "راجع الصنف ونوع الحركة والكمية والتاريخ." };
  }

  const database = getDatabase();
  const result = await database.transaction(async (transaction) => {
    const [existing] = await transaction
      .select({
        id: kitchenWithdrawalMovements.id,
        itemId: kitchenWithdrawalMovements.itemId,
        createdAt: kitchenWithdrawalMovements.createdAt,
      })
      .from(kitchenWithdrawalMovements)
      .where(eq(kitchenWithdrawalMovements.id, parsed.data.id))
      .limit(1)
      .for("update");
    if (!existing) {
      return { error: "لم يتم العثور على حركة سحب المطبخ." } as const;
    }

    const itemIds = [...new Set([existing.itemId, parsed.data.itemId])];
    const items = await transaction
      .select({
        id: kitchenWithdrawalItems.id,
        name: kitchenWithdrawalItems.name,
        unit: kitchenWithdrawalItems.unit,
        active: kitchenWithdrawalItems.active,
      })
      .from(kitchenWithdrawalItems)
      .where(inArray(kitchenWithdrawalItems.id, itemIds))
      .for("update");
    const targetItem = items.find((item) => item.id === parsed.data.itemId);
    if (!targetItem) {
      return { error: "لم يتم العثور على الصنف." } as const;
    }
    if (!targetItem.active && targetItem.id !== existing.itemId) {
      return { error: "لا يمكن نقل الحركة إلى صنف غير نشط." } as const;
    }

    const existingMovements = await loadMovementsForItems(transaction, itemIds);
    const updatedMovement = {
      id: existing.id,
      itemId: targetItem.id,
      itemName: targetItem.name,
      unit: targetItem.unit,
      direction: parsed.data.direction,
      movementDate: parsed.data.movementDate,
      quantity: parsed.data.quantity,
      unitPrice: parsed.data.direction === "in" ? parsed.data.unitPrice : 0,
      recipient: parsed.data.recipient,
      note: parsed.data.note,
      // نحافظ على ترتيب الحركة الأصلي داخل اليوم نفسه.
      createdAt: existing.createdAt.toISOString(),
      total: 0,
    };

    for (const itemId of itemIds) {
      const item = items.find((row) => row.id === itemId);
      if (!item) continue;
      const movements = existingMovements
        .filter((row) => row.itemId === itemId && row.id !== existing.id)
        .concat(
          targetItem.id === itemId
            ? [{ ...updatedMovement, itemId }]
            : [],
        );
      const validation = validateKitchenWithdrawalMovements([item], movements);
      if (!validation.ok) return { error: validation.error } as const;
    }

    const [updated] = await transaction
      .update(kitchenWithdrawalMovements)
      .set({
        itemId: targetItem.id,
        direction: parsed.data.direction,
        movementDate: parsed.data.movementDate,
        quantity: parsed.data.quantity,
        unitPrice: updatedMovement.unitPrice,
        recipient: parsed.data.recipient,
        note: parsed.data.note,
      })
      .where(eq(kitchenWithdrawalMovements.id, existing.id))
      .returning({ id: kitchenWithdrawalMovements.id });
    if (!updated) {
      return { error: "تعذر تعديل حركة سحب المطبخ." } as const;
    }
    return { updated: true } as const;
  });

  if ("error" in result && result.error) {
    return { ok: false, error: result.error };
  }
  const [bundle] = await Promise.all([
    listKitchenWithdrawalsForCurrentUser(),
    recordAuditEvent({
      actorUserId: session.user.id,
      action: "update",
      entity: "kitchenWithdrawalMovements",
      entityId: parsed.data.id,
      metadata: {
        fields:
          "itemId,direction,quantity,movementDate,unitPrice,recipient,note",
      },
    }),
  ]);
  return { ok: true, bundle };
}

export async function deleteKitchenWithdrawalMovementAction(
  idInput: string,
): Promise<
  { ok: true; bundle: KitchenWithdrawalBundle } | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageKitchenWithdrawals");
  const id = idSchema.safeParse(idInput);
  if (!id.success) {
    return { ok: false, error: "معرّف الحركة غير صالح." };
  }

  const database = getDatabase();
  const result = await database.transaction(async (transaction) => {
    const [movement] = await transaction
      .select({
        id: kitchenWithdrawalMovements.id,
        itemId: kitchenWithdrawalMovements.itemId,
      })
      .from(kitchenWithdrawalMovements)
      .where(eq(kitchenWithdrawalMovements.id, id.data))
      .limit(1)
      .for("update");
    if (!movement) {
      return { error: "لم يتم العثور على حركة سحب المطبخ." } as const;
    }

    const item = await loadItemForUpdate(transaction, movement.itemId);
    if (!item) {
      return { error: "لم يتم العثور على الصنف." } as const;
    }

    const remaining = (
      await loadMovementsForItems(transaction, [movement.itemId])
    ).filter((row) => row.id !== movement.id);
    const validation = validateKitchenWithdrawalMovements([item], remaining);
    if (!validation.ok) {
      return {
        error: `لا يمكن حذف الحركة لأنها تجعل رصيد «${item.name}» سالبًا. عدّل الحركات اللاحقة أولًا.`,
      } as const;
    }

    await transaction
      .delete(kitchenWithdrawalMovements)
      .where(eq(kitchenWithdrawalMovements.id, movement.id));
    return { deleted: true } as const;
  });

  if ("error" in result && result.error) {
    return { ok: false, error: result.error };
  }
  const [bundle] = await Promise.all([
    listKitchenWithdrawalsForCurrentUser(),
    recordAuditEvent({
      actorUserId: session.user.id,
      action: "delete",
      entity: "kitchenWithdrawalMovements",
      entityId: id.data,
    }),
  ]);
  return { ok: true, bundle };
}
