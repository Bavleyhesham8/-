"use server";

import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db";
import {
  inventoryCategories,
  inventoryItems,
  inventoryMovements,
  inventoryPriceHistory,
  user,
  userInventoryCategories,
} from "@/db/schema";
import {
  requireAdministrator,
  requireStaffPermission,
} from "@/lib/auth-session";
import { recordAuditEvent } from "@/lib/audit-log";
import type {
  InventoryCategory,
  InventoryItem,
  InventoryMovement,
} from "@/lib/inventory-types";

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
const categorySchema = z.object({
  name: z.string().trim().min(1).max(120),
});
const itemSchema = z.object({
  categoryId: idSchema.optional(),
  name: z.string().trim().min(1).max(160),
  unit: z.string().trim().min(1).max(40),
  unitPrice: z.number().finite().min(0).max(1_000_000_000),
  active: z.boolean().optional(),
  initialQuantity: z.number().finite().nonnegative().max(1_000_000_000).default(0),
  initialQuantityDate: dateSchema.optional(),
});
const movementSchema = z.object({
  itemId: idSchema,
  direction: z.enum(["in", "out"]),
  quantity: z.number().finite().positive().max(1_000_000_000),
  movementDate: dateSchema,
  note: z.string().trim().max(500),
  destination: z.string().trim().max(160).default(""),
  recipient: z.string().trim().max(160).default(""),
});
const movementUpdateSchema = movementSchema.extend({
  id: idSchema,
  unitPrice: z.number().finite().min(0).max(1_000_000_000).optional(),
});

export async function saveInventoryCategoryAction(
  idInput: string | null,
  input: unknown,
): Promise<
  | { ok: true; category: InventoryCategory }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageWarehouse");
  const parsed = categorySchema.safeParse(input);
  const id = idInput ? idSchema.safeParse(idInput) : null;
  if (!parsed.success || (idInput && !id?.success)) {
    return { ok: false, error: "أدخل اسمًا صحيحًا للفئة." };
  }

  const name = parsed.data.name.normalize("NFC");
  const database = getDatabase();
  const [duplicate] = await database
    .select({ id: inventoryCategories.id })
    .from(inventoryCategories)
    .where(
      id?.success
        ? and(
            eq(inventoryCategories.name, name),
            ne(inventoryCategories.id, id.data),
          )
        : eq(inventoryCategories.name, name),
    )
    .limit(1);
  if (duplicate) return { ok: false, error: "اسم الفئة مستخدم بالفعل." };

  const [category] = id?.success
    ? await database
        .update(inventoryCategories)
        .set({ name, updatedAt: new Date() })
        .where(eq(inventoryCategories.id, id.data))
        .returning({
          id: inventoryCategories.id,
          name: inventoryCategories.name,
          active: inventoryCategories.active,
        })
    : await database
        .insert(inventoryCategories)
        .values({ name })
        .returning({
          id: inventoryCategories.id,
          name: inventoryCategories.name,
          active: inventoryCategories.active,
        });

  if (!category) return { ok: false, error: "لم يتم العثور على الفئة." };
  await recordAuditEvent({
    actorUserId: session.user.id,
    action: id?.success ? "update" : "create",
    entity: "inventoryCategories",
    entityId: category.id,
    metadata: { fields: "name" },
  });
  return { ok: true, category };
}

export async function setInventoryCategoryActiveAction(
  idInput: string,
  activeInput: boolean,
): Promise<
  | { ok: true; category: InventoryCategory }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageWarehouse");
  const id = idSchema.safeParse(idInput);
  const active = z.boolean().safeParse(activeInput);
  if (!id.success || !active.success) {
    return { ok: false, error: "بيانات الفئة غير صالحة." };
  }

  const database = getDatabase();
  const category = await database.transaction(async (transaction) => {
    const [existing] = await transaction
      .select({ id: inventoryCategories.id })
      .from(inventoryCategories)
      .where(eq(inventoryCategories.id, id.data))
      .limit(1)
      .for("update");
    if (!existing) return null;

    const [updated] = await transaction
      .update(inventoryCategories)
      .set({ active: active.data, updatedAt: new Date() })
      .where(eq(inventoryCategories.id, id.data))
      .returning({
        id: inventoryCategories.id,
        name: inventoryCategories.name,
        active: inventoryCategories.active,
      });

    if (!active.data) {
      await transaction
        .delete(userInventoryCategories)
        .where(eq(userInventoryCategories.categoryId, id.data));
    }
    return updated ?? null;
  });

  if (!category) return { ok: false, error: "لم يتم العثور على الفئة." };
  await recordAuditEvent({
    actorUserId: session.user.id,
    action: "update",
    entity: "inventoryCategories",
    entityId: category.id,
    metadata: { fields: "active" },
  });
  if (!active.data) {
    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "permission-change",
      entity: "userInventoryCategories",
      entityId: category.id,
      metadata: { fields: "categoryId" },
    });
  }
  return { ok: true, category };
}

export async function saveInventoryItemAction(
  idInput: string | null,
  input: unknown,
): Promise<
  | { ok: true; item: InventoryItem; movement?: InventoryMovement }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageWarehouse");
  const parsed = itemSchema.safeParse(input);
  const id = idInput ? idSchema.safeParse(idInput) : null;
  if (!parsed.success || (idInput && !id?.success)) {
    return { ok: false, error: "راجع بيانات الصنف والسعر والفئة." };
  }

  const {
    initialQuantity,
    initialQuantityDate,
    categoryId: requestedCategoryId,
    ...itemInput
  } = parsed.data;
  const itemBase = {
    ...itemInput,
    name: itemInput.name.normalize("NFC"),
    unit: itemInput.unit.normalize("NFC"),
  };
  const database = getDatabase();
  const result = await database.transaction(async (transaction) => {
    const [existing] = id?.success
      ? await transaction
          .select({
            id: inventoryItems.id,
            categoryId: inventoryItems.categoryId,
            unitPrice: inventoryItems.unitPrice,
          })
          .from(inventoryItems)
          .where(eq(inventoryItems.id, id.data))
          .limit(1)
          .for("update")
      : [];
    if (id?.success && !existing) {
      return { error: "لم يتم العثور على الصنف." } as const;
    }

    // الفئات مخفية من واجهة مخزن الأغذية، لكنها تبقى في البيانات.
    // عند الإنشاء نستخدم فئة «مخزن الأغذية» أو أول فئة نشطة أو ننشئها تلقائيًا،
    // وعند التعديل نحافظ على فئة الصنف الحالية دون تغيير تاريخه.
    let categoryId = existing?.categoryId ?? requestedCategoryId ?? null;
    if (!categoryId) {
      const [preferred] = await transaction
        .select({ id: inventoryCategories.id })
        .from(inventoryCategories)
        .where(
          and(
            eq(inventoryCategories.name, "مخزن الأغذية"),
            eq(inventoryCategories.active, true),
          ),
        )
        .limit(1)
        .for("update");
      if (preferred) {
        categoryId = preferred.id;
      } else {
        const [fallback] = await transaction
          .select({ id: inventoryCategories.id })
          .from(inventoryCategories)
          .where(eq(inventoryCategories.active, true))
          .limit(1)
          .for("update");
        if (fallback) {
          categoryId = fallback.id;
        } else {
          const [createdCategory] = await transaction
            .insert(inventoryCategories)
            .values({ name: "مخزن الأغذية" })
            .returning({ id: inventoryCategories.id });
          categoryId = createdCategory?.id ?? null;
        }
      }
    }
    if (!categoryId) {
      return { error: "تعذر تحديد فئة مخزن الأغذية." } as const;
    }

    const [category] = await transaction
      .select({
        id: inventoryCategories.id,
        active: inventoryCategories.active,
      })
      .from(inventoryCategories)
      .where(eq(inventoryCategories.id, categoryId))
      .limit(1)
      .for("update");
    if (
      !category ||
      (!category.active && existing?.categoryId !== categoryId)
    ) {
      return { error: "تعذر تحديد فئة مخزون صالحة للصنف." } as const;
    }

    const draft = { ...itemBase, categoryId };

    const [duplicate] = await transaction
      .select({ id: inventoryItems.id })
      .from(inventoryItems)
      .where(
        existing
          ? and(
              eq(inventoryItems.categoryId, draft.categoryId),
              eq(inventoryItems.name, draft.name),
              ne(inventoryItems.id, existing.id),
            )
          : and(
              eq(inventoryItems.categoryId, draft.categoryId),
              eq(inventoryItems.name, draft.name),
            ),
      )
      .limit(1);
    if (duplicate) {
      return { error: "يوجد صنف بهذا الاسم في مخزن الأغذية." } as const;
    }

    const [item] = existing
      ? await transaction
          .update(inventoryItems)
          .set({ ...draft, updatedAt: new Date() })
          .where(eq(inventoryItems.id, existing.id))
          .returning({
            id: inventoryItems.id,
            categoryId: inventoryItems.categoryId,
            name: inventoryItems.name,
            unit: inventoryItems.unit,
            unitPrice: inventoryItems.unitPrice,
            active: inventoryItems.active,
          })
      : await transaction
          .insert(inventoryItems)
          .values(draft)
          .returning({
            id: inventoryItems.id,
            categoryId: inventoryItems.categoryId,
            name: inventoryItems.name,
            unit: inventoryItems.unit,
            unitPrice: inventoryItems.unitPrice,
            active: inventoryItems.active,
          });
    if (existing && existing.unitPrice !== draft.unitPrice) {
      await transaction.insert(inventoryPriceHistory).values({
        itemId: existing.id,
        oldPrice: existing.unitPrice,
        newPrice: draft.unitPrice,
        changedBy: session.user.id,
      });
    }

    if (!existing && initialQuantity > 0) {
      const movementDate =
        initialQuantityDate ?? new Date().toISOString().slice(0, 10);
      const [movement] = await transaction
        .insert(inventoryMovements)
        .values({
          itemId: item.id,
          direction: "in",
          quantity: initialQuantity,
          unitPrice: item.unitPrice,
          movementDate,
          destination: "",
          recipient: "",
          note: "رصيد افتتاحي",
          createdBy: session.user.id,
        })
        .returning({
          id: inventoryMovements.id,
          itemId: inventoryMovements.itemId,
          direction: inventoryMovements.direction,
          quantity: inventoryMovements.quantity,
          unitPrice: inventoryMovements.unitPrice,
          movementDate: inventoryMovements.movementDate,
          destination: inventoryMovements.destination,
          recipient: inventoryMovements.recipient,
          note: inventoryMovements.note,
          voided: inventoryMovements.voided,
        });
      if (!movement) {
        return { error: "تعذر تسجيل الرصيد الافتتاحي للصنف." } as const;
      }
      return {
        item,
        movement: {
          ...movement,
          itemName: item.name,
          categoryId: item.categoryId,
          direction: "in" as const,
        },
      } as const;
    }

    return { item } as const;
  });

  if ("error" in result && result.error) {
    return { ok: false, error: result.error };
  }
  if (!("item" in result) || !result.item) {
    return { ok: false, error: "تعذر حفظ الصنف." };
  }
  await recordAuditEvent({
    actorUserId: session.user.id,
    action: id?.success ? "update" : "create",
    entity: "inventoryItems",
    entityId: result.item.id,
    metadata: {
      fields:
        initialQuantity > 0
          ? "categoryId,name,unit,unitPrice,initialQuantity"
          : "categoryId,name,unit,unitPrice",
    },
  });
  return {
    ok: true,
    item: result.item,
    ...("movement" in result ? { movement: result.movement } : {}),
  };
}

export async function setInventoryItemActiveAction(
  idInput: string,
  activeInput: boolean,
): Promise<
  { ok: true; item: InventoryItem } | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageWarehouse");
  const id = idSchema.safeParse(idInput);
  const active = z.boolean().safeParse(activeInput);
  if (!id.success || !active.success) {
    return { ok: false, error: "بيانات الصنف غير صالحة." };
  }

  const [item] = await getDatabase()
    .update(inventoryItems)
    .set({ active: active.data, updatedAt: new Date() })
    .where(eq(inventoryItems.id, id.data))
    .returning({
      id: inventoryItems.id,
      categoryId: inventoryItems.categoryId,
      name: inventoryItems.name,
      unit: inventoryItems.unit,
      unitPrice: inventoryItems.unitPrice,
      active: inventoryItems.active,
    });

  if (!item) return { ok: false, error: "لم يتم العثور على الصنف." };
  await recordAuditEvent({
    actorUserId: session.user.id,
    action: "update",
    entity: "inventoryItems",
    entityId: item.id,
    metadata: { fields: "active" },
  });
  return { ok: true, item };
}

export async function recordInventoryMovementAction(
  input: unknown,
): Promise<
  { ok: true; movement: InventoryMovement }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageWarehouse");
  const parsed = movementSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "راجع نوع الحركة والكمية والتاريخ." };
  }

  const database = getDatabase();
  const result = await database.transaction(async (transaction) => {
    const [item] = await transaction
      .select({
        id: inventoryItems.id,
        categoryId: inventoryItems.categoryId,
        name: inventoryItems.name,
        unitPrice: inventoryItems.unitPrice,
        active: inventoryItems.active,
      })
      .from(inventoryItems)
      .where(eq(inventoryItems.id, parsed.data.itemId))
      .limit(1)
      .for("update");
    if (!item || !item.active) {
      return { error: "لم يتم العثور على الصنف أو أنه غير نشط." } as const;
    }

    const movements = await transaction
      .select({
        direction: inventoryMovements.direction,
        quantity: inventoryMovements.quantity,
      })
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.itemId, item.id),
          eq(inventoryMovements.voided, false),
        ),
      );
    const balance = movements.reduce(
      (total, movement) =>
        total +
        (movement.direction === "in" ? movement.quantity : -movement.quantity),
      0,
    );
    if (
      parsed.data.direction === "out" &&
      parsed.data.quantity > balance + 1e-9
    ) {
      return { error: "الكمية المنصرفة أكبر من الرصيد المتاح." } as const;
    }

    const [created] = await transaction
      .insert(inventoryMovements)
      .values({
        ...parsed.data,
        unitPrice: item.unitPrice,
        createdBy: session.user.id,
      })
      .returning({
        id: inventoryMovements.id,
        itemId: inventoryMovements.itemId,
        direction: inventoryMovements.direction,
        quantity: inventoryMovements.quantity,
        unitPrice: inventoryMovements.unitPrice,
        movementDate: inventoryMovements.movementDate,
        destination: inventoryMovements.destination,
        recipient: inventoryMovements.recipient,
        note: inventoryMovements.note,
        voided: inventoryMovements.voided,
      });

    return {
      movement: {
        ...created,
        categoryId: item.categoryId,
        itemName: item.name,
      },
    } as const;
  });

  if ("error" in result && result.error) {
    return { ok: false, error: result.error };
  }
  if (!("movement" in result) || !result.movement) {
    return { ok: false, error: "تعذر تسجيل حركة المخزون." };
  }
  await recordAuditEvent({
    actorUserId: session.user.id,
    action: "create",
    entity: "inventoryMovements",
    entityId: result.movement.id,
    metadata: { fields: "itemId,direction,quantity,movementDate" },
  });
  return { ok: true, movement: result.movement };
}

/**
 * تعديل أي حركة مخزون مع إعادة التحقق من الرصيد.
 * الرصيد نفسه محسوب من الحركات، لذلك تعديل الكمية أو النوع أو الصنف
 * يعيد ضبط رصيد الصنف تلقائيًا دون أي حقل رصيد منفصل.
 */
export async function updateInventoryMovementAction(
  input: unknown,
): Promise<
  { ok: true; movement: InventoryMovement } | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageWarehouse");
  const parsed = movementUpdateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "راجع الصنف ونوع الحركة والكمية والتاريخ." };
  }

  const database = getDatabase();
  const result = await database.transaction(async (transaction) => {
    const [movement] = await transaction
      .select({
        id: inventoryMovements.id,
        itemId: inventoryMovements.itemId,
        unitPrice: inventoryMovements.unitPrice,
        voided: inventoryMovements.voided,
      })
      .from(inventoryMovements)
      .where(eq(inventoryMovements.id, parsed.data.id))
      .limit(1)
      .for("update");
    if (!movement) {
      return { error: "لم يتم العثور على حركة المخزون." } as const;
    }
    if (movement.voided) {
      return { error: "لا يمكن تعديل حركة ملغاة." } as const;
    }

    const itemIds = [...new Set([movement.itemId, parsed.data.itemId])];
    const itemRows = await transaction
      .select({
        id: inventoryItems.id,
        categoryId: inventoryItems.categoryId,
        name: inventoryItems.name,
        active: inventoryItems.active,
      })
      .from(inventoryItems)
      .where(inArray(inventoryItems.id, itemIds))
      .for("update");
    const targetItem = itemRows.find((item) => item.id === parsed.data.itemId);
    if (!targetItem) {
      return { error: "لم يتم العثور على الصنف." } as const;
    }
    if (!targetItem.active && targetItem.id !== movement.itemId) {
      return { error: "لا يمكن نقل الحركة إلى صنف غير نشط." } as const;
    }

    const otherMovements = await transaction
      .select({
        direction: inventoryMovements.direction,
        quantity: inventoryMovements.quantity,
      })
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.itemId, targetItem.id),
          eq(inventoryMovements.voided, false),
          ne(inventoryMovements.id, movement.id),
        ),
      );
    const balance = otherMovements.reduce(
      (total, row) =>
        total + (row.direction === "in" ? row.quantity : -row.quantity),
      0,
    );
    if (
      parsed.data.direction === "out" &&
      parsed.data.quantity > balance + 1e-9
    ) {
      return { error: "الكمية المنصرفة أكبر من الرصيد المتاح." } as const;
    }

    const [updated] = await transaction
      .update(inventoryMovements)
      .set({
        itemId: parsed.data.itemId,
        direction: parsed.data.direction,
        quantity: parsed.data.quantity,
        unitPrice: parsed.data.unitPrice ?? movement.unitPrice,
        movementDate: parsed.data.movementDate,
        destination: parsed.data.destination,
        recipient: parsed.data.recipient,
        note: parsed.data.note,
      })
      .where(eq(inventoryMovements.id, movement.id))
      .returning({
        id: inventoryMovements.id,
        itemId: inventoryMovements.itemId,
        direction: inventoryMovements.direction,
        quantity: inventoryMovements.quantity,
        unitPrice: inventoryMovements.unitPrice,
        movementDate: inventoryMovements.movementDate,
        destination: inventoryMovements.destination,
        recipient: inventoryMovements.recipient,
        note: inventoryMovements.note,
        voided: inventoryMovements.voided,
      });
    if (!updated) {
      return { error: "تعذر تعديل حركة المخزون." } as const;
    }
    return {
      movement: {
        ...updated,
        itemName: targetItem.name,
        categoryId: targetItem.categoryId,
      },
    } as const;
  });

  if ("error" in result && result.error) {
    return { ok: false, error: result.error };
  }
  if (!("movement" in result) || !result.movement) {
    return { ok: false, error: "تعذر تعديل حركة المخزون." };
  }
  await recordAuditEvent({
    actorUserId: session.user.id,
    action: "update",
    entity: "inventoryMovements",
    entityId: result.movement.id,
    metadata: {
      fields:
        "itemId,direction,quantity,unitPrice,movementDate,destination,recipient,note",
    },
  });
  return { ok: true, movement: result.movement };
}

/**
 * حذف صنف من مخزن الأغذية نهائيًا مع كل حركاته وسجل تغيّر سعره.
 * الرصيد يُحسب من الحركات مباشرة، لذلك يختفي رصيد الصنف مع حركاته.
 */
export async function deleteInventoryItemAction(
  idInput: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requireStaffPermission("canManageWarehouse");
  const id = idSchema.safeParse(idInput);
  if (!id.success) {
    return { ok: false, error: "معرّف الصنف غير صالح." };
  }

  const database = getDatabase();
  const result = await database.transaction(async (transaction) => {
    const [item] = await transaction
      .select({ id: inventoryItems.id, name: inventoryItems.name })
      .from(inventoryItems)
      .where(eq(inventoryItems.id, id.data))
      .limit(1)
      .for("update");
    if (!item) return { error: "لم يتم العثور على الصنف." } as const;

    await transaction
      .delete(inventoryMovements)
      .where(eq(inventoryMovements.itemId, item.id));
    await transaction
      .delete(inventoryPriceHistory)
      .where(eq(inventoryPriceHistory.itemId, item.id));
    await transaction
      .delete(inventoryItems)
      .where(eq(inventoryItems.id, item.id));

    return { ok: true, name: item.name } as const;
  });

  if ("error" in result && typeof result.error === "string") {
    return { ok: false, error: result.error };
  }

  await recordAuditEvent({
    actorUserId: session.user.id,
    action: "delete",
    entity: "inventoryItems",
    entityId: id.data,
    metadata: { fields: "item,movements,priceHistory" },
  });
  return { ok: true };
}

/**
 * حذف حركة مخزون نهائيًا. بما أن الأرصدة تُحسب من الحركات، فإن حذف حركة
 * منصرف يعيد الكمية المخصومة تلقائيًا إلى رصيد الصنف.
 */
export async function deleteInventoryMovementAction(
  idInput: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requireStaffPermission("canManageWarehouse");
  const id = idSchema.safeParse(idInput);
  if (!id.success) {
    return { ok: false, error: "معرّف حركة المخزون غير صالح." };
  }

  const database = getDatabase();
  const result = await database.transaction(async (transaction) => {
    const [movement] = await transaction
      .select({
        id: inventoryMovements.id,
        itemId: inventoryMovements.itemId,
        direction: inventoryMovements.direction,
        quantity: inventoryMovements.quantity,
      })
      .from(inventoryMovements)
      .where(eq(inventoryMovements.id, id.data))
      .limit(1)
      .for("update");
    if (!movement) {
      return { error: "لم يتم العثور على حركة المخزون." } as const;
    }

    const itemMovements = await transaction
      .select({
        id: inventoryMovements.id,
        direction: inventoryMovements.direction,
        quantity: inventoryMovements.quantity,
        voided: inventoryMovements.voided,
      })
      .from(inventoryMovements)
      .where(eq(inventoryMovements.itemId, movement.itemId));
    const projectedBalance = itemMovements.reduce((total, row) => {
      if (row.voided || row.id === movement.id) return total;
      return (
        total + (row.direction === "in" ? row.quantity : -row.quantity)
      );
    }, 0);
    if (projectedBalance < -1e-9) {
      return {
        error:
          "لا يمكن حذف الحركة لأن رصيد الصنف سيصبح سالبًا. احذف الحركات اللاحقة أولًا أو عدّل الرصيد.",
      } as const;
    }

    await transaction
      .delete(inventoryMovements)
      .where(eq(inventoryMovements.id, movement.id));
    return { ok: true } as const;
  });

  if ("error" in result && typeof result.error === "string") {
    return { ok: false, error: result.error };
  }
  await recordAuditEvent({
    actorUserId: session.user.id,
    action: "delete",
    entity: "inventoryMovements",
    entityId: id.data,
    metadata: { fields: "movement" },
  });
  return { ok: true };
}

export async function voidInventoryMovementAction(
  idInput: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requireStaffPermission("canManageWarehouse");
  const id = idSchema.safeParse(idInput);
  if (!id.success) {
    return { ok: false, error: "معرّف حركة المخزون غير صالح." };
  }

  const [movement] = await getDatabase()
    .update(inventoryMovements)
    .set({
      voided: true,
      voidedAt: new Date(),
      voidedBy: session.user.id,
    })
    .where(
      and(
        eq(inventoryMovements.id, id.data),
        eq(inventoryMovements.voided, false),
      ),
    )
    .returning({ id: inventoryMovements.id });

  if (!movement) {
    return { ok: false, error: "الحركة غير موجودة أو ملغاة بالفعل." };
  }
  await recordAuditEvent({
    actorUserId: session.user.id,
    action: "delete",
    entity: "inventoryMovements",
    entityId: movement.id,
    metadata: { fields: "voided,voidedAt,voidedBy" },
  });
  return { ok: true };
}

export async function updateStaffInventoryAccessAction(
  userIdInput: string,
  categoryIdsInput: unknown,
): Promise<
  | { ok: true; categoryIds: string[] }
  | { ok: false; error: string }
> {
  const session = await requireAdministrator();
  const userId = z.string().min(1).max(200).safeParse(userIdInput);
  const categoryIds = z.array(idSchema).max(100).safeParse(categoryIdsInput);
  if (!userId.success || !categoryIds.success) {
    return { ok: false, error: "بيانات صلاحيات المخزون غير صالحة." };
  }

  const uniqueCategoryIds = [...new Set(categoryIds.data)];
  const database = getDatabase();
  const result = await database.transaction(async (transaction) => {
    const [staff] = await transaction
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.id, userId.data), ne(user.role, "admin")))
      .limit(1)
      .for("update");
    if (!staff) return false;

    if (uniqueCategoryIds.length) {
      const foundCategories = await transaction
        .select({ id: inventoryCategories.id })
        .from(inventoryCategories)
        .where(
          and(
            inArray(inventoryCategories.id, uniqueCategoryIds),
            eq(inventoryCategories.active, true),
          ),
        );
      if (foundCategories.length !== uniqueCategoryIds.length) return false;
    }

    await transaction
      .delete(userInventoryCategories)
      .where(eq(userInventoryCategories.userId, userId.data));

    if (uniqueCategoryIds.length) {
      await transaction.insert(userInventoryCategories).values(
        uniqueCategoryIds.map((categoryId) => ({
          userId: userId.data,
          categoryId,
          grantedBy: session.user.id,
        })),
      );
    }
    return true;
  });

  if (!result) {
    return { ok: false, error: "لم يتم العثور على الموظف أو إحدى فئات المخزون." };
  }
  await recordAuditEvent({
    actorUserId: session.user.id,
    action: "permission-change",
    entity: "userInventoryCategories",
    entityId: userId.data,
    metadata: { fields: "categoryIds" },
  });
  return { ok: true, categoryIds: uniqueCategoryIds };
}
