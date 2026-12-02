"use server";

import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db";
import {
  meatSalePayments,
  meatSaleStockMovementLinks,
  meatSaleVoids,
  meatSalesInvoiceLines,
  meatSalesInvoices,
  refrigeratorItemCatalog,
  refrigeratorItems,
  refrigeratorStockLedger,
  refrigeratorStockVoids,
} from "@/db/schema";
import { requireStaffPermission } from "@/lib/auth-session";
import { recordAuditEvent } from "@/lib/audit-log";
import {
  lockSerialSequence,
  meatInvoiceReferences,
  refrigeratorItemReferences,
  resequenceAfterDelete,
} from "@/lib/resequence";
import type { SerialNumberChange } from "@/lib/serial-number-remap";
import type {
  MeatSaleInvoice,
  MeatSaleLine,
  MeatSalePayment,
  RefrigeratorCatalogItem,
  RefrigeratorMovement,
  RefrigeratorProduct,
} from "@/lib/meat-sales-types";

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    );
  });

const productSchema = z.object({
  itemCategory: z.string().trim().min(1).max(160),
  price: z.number().finite().min(0).max(1_000_000_000),
  quantity: z.number().finite().min(0).max(1_000_000_000).optional().default(0),
  receivedDate: dateSchema.optional(),
});

const updateProductSchema = z.object({
  catalogId: z.number().int().positive(),
  itemNumber: z.number().int().positive(),
  itemCategory: z.string().trim().min(1).max(160),
  price: z.number().finite().min(0).max(1_000_000_000),
  quantity: z.number().finite().min(0).max(1_000_000),
  adjustmentDate: dateSchema,
});

const deleteProductSchema = z.object({
  catalogId: z.number().int().positive(),
});

const receiptSchema = z.object({
  itemNumber: z.number().int().positive(),
  quantity: z.number().finite().positive().max(1_000_000),
  price: z.number().finite().min(0).max(1_000_000_000),
  receivedDate: dateSchema,
});

const saleSchema = z.object({
  saleDate: dateSchema,
  issuePermitNumber: z.number().finite().positive().nullable(),
  beneficiary: z.string().trim().min(1).max(160),
  discount: z.number().finite().min(0).max(1_000_000_000).optional().default(0),
  items: z
    .array(
      z.object({
        itemNumber: z.number().int().positive(),
        price: z.number().finite().min(0).max(1_000_000_000),
        quantity: z.number().finite().positive().max(1_000_000),
      }),
    )
    .min(1)
    .max(100),
});

const updateSaleSchema = saleSchema.extend({
  invoiceNumber: z.number().int().positive(),
  paid: z.number().finite().min(0).max(1_000_000_000),
});

class MeatSalesActionError extends Error {}

export async function saveRefrigeratorProductAction(
  input: unknown,
): Promise<
  | {
      ok: true;
      catalogItem: RefrigeratorCatalogItem;
      product: RefrigeratorProduct;
      movement: RefrigeratorMovement | null;
    }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageMeatSales");
  const parsed = productSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "أدخل اسم الصنف والسعر والكمية بصورة صحيحة." };
  }
  const itemCategory = parsed.data.itemCategory.normalize("NFC");
  const database = getDatabase();
  try {
    const result = await database.transaction(async (transaction) => {
      const [catalogItem] = await transaction
        .insert(refrigeratorItemCatalog)
        .values({
          itemCategory,
          price: parsed.data.price,
          quantity: 0,
        })
        .onConflictDoNothing()
        .returning({
          id: refrigeratorItemCatalog.id,
          itemCategory: refrigeratorItemCatalog.itemCategory,
          price: refrigeratorItemCatalog.price,
          quantity: refrigeratorItemCatalog.quantity,
        });
      if (!catalogItem) {
        return { error: "اسم الصنف مستخدم بالفعل في دليل الأصناف." } as const;
      }

      const [product] = await transaction
        .insert(refrigeratorItems)
        .values({
          itemCategory,
          catalogId: catalogItem.id,
        })
        .returning({
          id: refrigeratorItems.id,
          itemNumber: refrigeratorItems.itemNumber,
          catalogId: refrigeratorItems.catalogId,
          itemCategory: refrigeratorItems.itemCategory,
          voucherNumber: refrigeratorItems.voucherNumber,
          beneficiary: refrigeratorItems.beneficiary,
        });
      if (!product) {
        throw new MeatSalesActionError("تعذر تسجيل صنف الثلاجة.");
      }

      let movement: RefrigeratorMovement | null = null;
      if (parsed.data.quantity > 0) {
        const receivedDate =
          parsed.data.receivedDate ?? new Date().toISOString().slice(0, 10);
        const [receipt] = await transaction
          .insert(refrigeratorStockLedger)
          .values({
            itemCategory,
            quantity: parsed.data.quantity,
            price: parsed.data.price,
            total: parsed.data.quantity * parsed.data.price,
            itemNumber: product.itemNumber,
            direction: "in",
            receivedDate,
            createdBy: session.user.id,
          })
          .returning({ id: refrigeratorStockLedger.id });
        if (!receipt) {
          throw new MeatSalesActionError("تعذر تسجيل رصيد الصنف الافتتاحي.");
        }
        movement = {
          id: receipt.id,
          itemNumber: product.itemNumber,
          itemCategory,
          direction: "in",
          quantity: parsed.data.quantity,
          price: parsed.data.price,
          total: parsed.data.quantity * parsed.data.price,
          outgoing: null,
          receivedDate,
          outgoingDate: null,
          issuePermitNumber: null,
          recipient: "",
          needsReview: false,
          voided: false,
          voidReason: "",
        };
      }
      return { catalogItem, product, movement } as const;
    });
    if ("error" in result && typeof result.error === "string") {
      return { ok: false, error: result.error };
    }
    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "create",
      entity: "refrigeratorItemCatalog",
      entityId: result.catalogItem.id,
      metadata: { fields: "itemCategory,price,quantity" },
    });
    return {
      ok: true,
      catalogItem: result.catalogItem,
      product: {
        ...result.product,
        voucherNumber: result.product.voucherNumber ?? null,
        beneficiary: result.product.beneficiary,
      },
      movement: result.movement,
    };
  } catch (error) {
    if (error instanceof MeatSalesActionError) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

export async function updateRefrigeratorProductAction(
  input: unknown,
): Promise<
  | { ok: true; catalogItem: RefrigeratorCatalogItem; product: RefrigeratorProduct; movement: RefrigeratorMovement | null }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageMeatSales");
  const parsed = updateProductSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "راجع اسم الصنف والسعر والكمية." };
  }
  const itemCategory = parsed.data.itemCategory.normalize("NFC");
  const database = getDatabase();
  try {
    const result = await database.transaction(async (transaction) => {
      const [currentProduct] = await transaction
        .select({ id: refrigeratorItems.id, catalogId: refrigeratorItems.catalogId })
        .from(refrigeratorItems)
        .where(eq(refrigeratorItems.itemNumber, parsed.data.itemNumber));
      if (!currentProduct || currentProduct.catalogId !== parsed.data.catalogId) {
        return { error: "لم يتم العثور على الصنف." } as const;
      }
      const [currentCatalog] = await transaction
        .select({ id: refrigeratorItemCatalog.id })
        .from(refrigeratorItemCatalog)
        .where(eq(refrigeratorItemCatalog.id, parsed.data.catalogId));
      if (!currentCatalog) return { error: "لم يتم العثور على الصنف." } as const;

      const movementRows = await transaction
        .select({
          direction: refrigeratorStockLedger.direction,
          quantity: refrigeratorStockLedger.quantity,
          outgoing: refrigeratorStockLedger.outgoing,
          needsReview: refrigeratorStockLedger.needsReview,
          voided: refrigeratorStockVoids.movementId,
        })
        .from(refrigeratorStockLedger)
        .leftJoin(
          refrigeratorStockVoids,
          eq(refrigeratorStockVoids.movementId, refrigeratorStockLedger.id),
        )
        .where(eq(refrigeratorStockLedger.itemNumber, parsed.data.itemNumber));
      const currentQuantity = movementRows.reduce((balance, movement) => {
        if (movement.voided !== null || movement.needsReview) return balance;
        return balance + (movement.quantity ?? 0) - (movement.outgoing ?? 0);
      }, 0);
      const difference = parsed.data.quantity - currentQuantity;

      const [catalogItem] = await transaction
        .update(refrigeratorItemCatalog)
        .set({ itemCategory, price: parsed.data.price })
        .where(eq(refrigeratorItemCatalog.id, parsed.data.catalogId))
        .returning({
          id: refrigeratorItemCatalog.id,
          itemCategory: refrigeratorItemCatalog.itemCategory,
          price: refrigeratorItemCatalog.price,
          quantity: refrigeratorItemCatalog.quantity,
        });
      const [product] = await transaction
        .update(refrigeratorItems)
        .set({ itemCategory })
        .where(eq(refrigeratorItems.itemNumber, parsed.data.itemNumber))
        .returning({
          id: refrigeratorItems.id,
          itemNumber: refrigeratorItems.itemNumber,
          catalogId: refrigeratorItems.catalogId,
          itemCategory: refrigeratorItems.itemCategory,
          voucherNumber: refrigeratorItems.voucherNumber,
          beneficiary: refrigeratorItems.beneficiary,
        });

      let movement: RefrigeratorMovement | null = null;
      if (Math.abs(difference) > 0.000001) {
        const quantity = Math.abs(difference);
        const incoming = difference > 0;
        const total = quantity * parsed.data.price;
        const [savedMovement] = await transaction
          .insert(refrigeratorStockLedger)
          .values({
            itemCategory,
            itemNumber: parsed.data.itemNumber,
            direction: incoming ? "in" : "out",
            quantity: incoming ? quantity : null,
            outgoing: incoming ? null : quantity,
            price: parsed.data.price,
            total,
            receivedDate: incoming ? parsed.data.adjustmentDate : null,
            outgoingDate: incoming ? null : parsed.data.adjustmentDate,
            recipient: incoming ? null : "تسوية رصيد",
            createdBy: session.user.id,
          })
          .returning({ id: refrigeratorStockLedger.id });
        if (!savedMovement) throw new MeatSalesActionError("تعذر حفظ تعديل الرصيد.");
        movement = {
          id: savedMovement.id,
          itemNumber: parsed.data.itemNumber,
          itemCategory,
          direction: incoming ? "in" : "out",
          quantity: incoming ? quantity : null,
          outgoing: incoming ? null : quantity,
          price: parsed.data.price,
          total,
          receivedDate: incoming ? parsed.data.adjustmentDate : null,
          outgoingDate: incoming ? null : parsed.data.adjustmentDate,
          issuePermitNumber: null,
          recipient: incoming ? null : "تسوية رصيد",
          needsReview: false,
          voided: false,
          voidReason: "",
        };
      }
      return { catalogItem, product, movement } as const;
    });
    if ("error" in result && typeof result.error === "string") {
      return { ok: false, error: result.error };
    }
    if (!result.catalogItem || !result.product || result.movement === undefined) {
      return { ok: false, error: "تعذر حفظ تعديل الصنف." };
    }
    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "update",
      entity: "refrigeratorItemCatalog",
      entityId: result.catalogItem.id,
      metadata: { fields: "itemCategory,price,quantity" },
    });
    return {
      ok: true,
      catalogItem: result.catalogItem,
      product: {
        ...result.product,
        beneficiary: result.product.beneficiary ?? null,
      },
      movement: result.movement,
    };
  } catch (error) {
    if (error instanceof MeatSalesActionError) return { ok: false, error: error.message };
    return { ok: false, error: "تعذر حفظ تعديل الصنف. قد يكون الاسم مستخدمًا لصنف آخر." };
  }
}

/**
 * حذف صنف من دليل الثلاجة وأرصدتها.
 *
 * لا يُسمح بالحذف إذا كان الصنف مرتبطًا ببنود فواتير بيع، حفاظًا على سجل
 * الفواتير. أما حركات الوارد/المنصرف المستقلة فيُحذف معها الصنف نهائيًا،
 * وبذلك يختفي أيضًا من شاشة الأرصدة.
 */
export async function deleteRefrigeratorProductAction(
  input: unknown,
): Promise<
  | {
      ok: true;
      catalogId: number;
      itemNumber: number | null;
      renumbered: SerialNumberChange[];
    }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageMeatSales");
  const parsed = deleteProductSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "معرّف الصنف غير صالح." };
  }

  const database = getDatabase();
  try {
    const result = await database.transaction(async (transaction) => {
      await lockSerialSequence(transaction, {
        table: "راس الثلاجة",
        column: "رقم الصنف",
      });

      const [product] = await transaction
        .select({ itemNumber: refrigeratorItems.itemNumber })
        .from(refrigeratorItems)
        .where(eq(refrigeratorItems.catalogId, parsed.data.catalogId))
        .limit(1)
        .for("update");

      let renumbered: SerialNumberChange[] = [];

      if (product) {
        const [invoiceLine] = await transaction
          .select({ id: meatSalesInvoiceLines.id })
          .from(meatSalesInvoiceLines)
          .where(
            eq(
              meatSalesInvoiceLines.refrigeratorItemNumber,
              product.itemNumber,
            ),
          )
          .limit(1);
        if (invoiceLine) {
          return {
            error:
              "لا يمكن حذف الصنف لارتباطه بفواتير بيع مسجلة. احذف الفواتير المرتبطة أولًا.",
          } as const;
        }

        const movements = await transaction
          .select({ id: refrigeratorStockLedger.id })
          .from(refrigeratorStockLedger)
          .where(eq(refrigeratorStockLedger.itemNumber, product.itemNumber));
        const movementIds = movements.map((movement) => movement.id);
        if (movementIds.length) {
          await transaction
            .delete(meatSaleStockMovementLinks)
            .where(
              inArray(meatSaleStockMovementLinks.movementId, movementIds),
            );
          await transaction
            .delete(refrigeratorStockVoids)
            .where(inArray(refrigeratorStockVoids.movementId, movementIds));
          await transaction
            .delete(refrigeratorStockLedger)
            .where(inArray(refrigeratorStockLedger.id, movementIds));
        }

        await transaction
          .delete(refrigeratorItems)
          .where(eq(refrigeratorItems.itemNumber, product.itemNumber));

        renumbered = await resequenceAfterDelete(transaction, {
          table: "راس الثلاجة",
          column: "رقم الصنف",
          references: refrigeratorItemReferences,
        });
      }

      const [deletedCatalog] = await transaction
        .delete(refrigeratorItemCatalog)
        .where(eq(refrigeratorItemCatalog.id, parsed.data.catalogId))
        .returning({ id: refrigeratorItemCatalog.id });
      if (!deletedCatalog) {
        return { error: "لم يتم العثور على الصنف." } as const;
      }

      return {
        catalogId: deletedCatalog.id,
        itemNumber: product?.itemNumber ?? null,
        renumbered,
      } as const;
    });

    if ("error" in result && typeof result.error === "string") {
      return { ok: false, error: result.error };
    }

    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "delete",
      entity: "refrigeratorItemCatalog",
      entityId: result.catalogId,
      metadata: { fields: "itemCategory,price,itemNumber,stockMovements" },
    });
    return {
      ok: true,
      catalogId: result.catalogId,
      itemNumber: result.itemNumber,
      renumbered: result.renumbered,
    };
  } catch (error) {
    if (error instanceof MeatSalesActionError) {
      return { ok: false, error: error.message };
    }
    return {
      ok: false,
      error:
        "تعذر حذف الصنف. تحقق من ارتباطه بحركات أو فواتير أخرى.",
    };
  }
}

export async function recordRefrigeratorReceiptAction(
  input: unknown,
): Promise<
  { ok: true; movement: RefrigeratorMovement }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageMeatSales");
  const parsed = receiptSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "راجع صنف الثلاجة والكمية والسعر والتاريخ." };
  }
  const database = getDatabase();
  try {
    const result = await database.transaction(async (transaction) => {
      const [product] = await transaction
        .select({
          itemNumber: refrigeratorItems.itemNumber,
          itemCategory: refrigeratorItems.itemCategory,
        })
        .from(refrigeratorItems)
        .where(eq(refrigeratorItems.itemNumber, parsed.data.itemNumber))
        .limit(1)
        .for("update");
      if (!product) return { error: "لم يتم العثور على صنف الثلاجة." } as const;

      const [movement] = await transaction
        .insert(refrigeratorStockLedger)
        .values({
          itemCategory: product.itemCategory,
          quantity: parsed.data.quantity,
          price: parsed.data.price,
          total: parsed.data.quantity * parsed.data.price,
          itemNumber: product.itemNumber,
          direction: "in",
          receivedDate: parsed.data.receivedDate,
          createdBy: session.user.id,
        })
        .returning({ id: refrigeratorStockLedger.id });
      if (!movement) {
        throw new MeatSalesActionError("تعذر تسجيل وارد الثلاجة.");
      }
      return {
        movement: {
          id: movement.id,
          itemNumber: product.itemNumber,
          itemCategory: product.itemCategory,
          direction: "in" as const,
          quantity: parsed.data.quantity,
          price: parsed.data.price,
          total: parsed.data.quantity * parsed.data.price,
          outgoing: null,
          receivedDate: parsed.data.receivedDate,
          outgoingDate: null,
          issuePermitNumber: null,
          recipient: "",
          needsReview: false,
          voided: false,
          voidReason: "",
        },
      } as const;
    });
    if ("error" in result && typeof result.error === "string") {
      return { ok: false, error: result.error };
    }
    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "create",
      entity: "refrigeratorStockLedger",
      entityId: result.movement.id,
      metadata: { fields: "itemNumber,direction,quantity,price,receivedDate" },
    });
    return { ok: true, movement: result.movement };
  } catch (error) {
    if (error instanceof MeatSalesActionError) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

export async function createMeatSaleAction(
  input: unknown,
): Promise<
  { ok: true; invoice: MeatSaleInvoice; movements: RefrigeratorMovement[] }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageMeatSales");
  const parsed = saleSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "راجع التاريخ والمستفيد وبنود الفاتورة." };
  }

  const database = getDatabase();
  try {
    const result = await database.transaction(async (transaction) => {
      const itemNumbers = [
        ...new Set(parsed.data.items.map((item) => item.itemNumber)),
      ].sort((a, b) => a - b);
      const products = await transaction
        .select({
          id: refrigeratorItems.id,
          itemNumber: refrigeratorItems.itemNumber,
          itemCategory: refrigeratorItems.itemCategory,
          catalogId: refrigeratorItems.catalogId,
          price: refrigeratorItemCatalog.price,
        })
        .from(refrigeratorItems)
        .innerJoin(
          refrigeratorItemCatalog,
          eq(refrigeratorItemCatalog.id, refrigeratorItems.catalogId),
        )
        .where(inArray(refrigeratorItems.itemNumber, itemNumbers))
        .orderBy(refrigeratorItems.itemNumber)
        .for("update");
      if (products.length !== itemNumbers.length) {
        return { error: "لم يتم العثور على أحد أصناف الثلاجة." } as const;
      }
      const productByNumber = new Map(
        products.map((product) => [product.itemNumber, product]),
      );
      const subtotal = parsed.data.items.reduce(
        (sum, item) => sum + item.price * item.quantity,
        0,
      );
      if (!Number.isFinite(subtotal) || subtotal <= 0) {
        return { error: "إجمالي الفاتورة غير صالح." } as const;
      }
      const discount = parsed.data.discount;
      if (discount > subtotal + 1e-9) {
        return { error: "الخصم أكبر من إجمالي الفاتورة." } as const;
      }
      const total = subtotal - discount;
      if (!Number.isFinite(total) || total <= 0) {
        return { error: "صافي الفاتورة بعد الخصم غير صالح." } as const;
      }

      const ledger = await transaction
        .select({
          id: refrigeratorStockLedger.id,
          itemNumber: refrigeratorStockLedger.itemNumber,
          quantity: refrigeratorStockLedger.quantity,
          outgoing: refrigeratorStockLedger.outgoing,
        })
        .from(refrigeratorStockLedger)
        .leftJoin(
          refrigeratorStockVoids,
          eq(
            refrigeratorStockVoids.movementId,
            refrigeratorStockLedger.id,
          ),
        )
        .where(
          and(
            inArray(refrigeratorStockLedger.itemNumber, itemNumbers),
            isNull(refrigeratorStockVoids.movementId),
            eq(refrigeratorStockLedger.needsReview, false),
          ),
        );
      const balances = new Map<number, number>();
      for (const movement of ledger) {
        balances.set(
          movement.itemNumber,
          (balances.get(movement.itemNumber) ?? 0) +
            (movement.quantity ?? 0) -
            (movement.outgoing ?? 0),
        );
      }
      const requested = new Map<number, number>();
      for (const item of parsed.data.items) {
        requested.set(
          item.itemNumber,
          (requested.get(item.itemNumber) ?? 0) + item.quantity,
        );
      }
      for (const [itemNumber, quantity] of requested) {
        if (quantity > (balances.get(itemNumber) ?? 0) + 1e-9) {
          return {
            error: `الرصيد المتاح غير كافٍ للصنف ${productByNumber.get(itemNumber)?.itemCategory ?? itemNumber}.`,
          } as const;
        }
      }

      const [header] = await transaction
        .insert(meatSalesInvoices)
        .values({
          saleDate: parsed.data.saleDate,
          issuePermitNumber: parsed.data.issuePermitNumber,
          beneficiary: parsed.data.beneficiary,
          discount,
          createdBy: session.user.id,
        })
        .returning({ invoiceNumber: meatSalesInvoices.invoiceNumber });
      if (!header) {
        throw new MeatSalesActionError("تعذر إنشاء فاتورة بيع اللحوم.");
      }

      const movements: RefrigeratorMovement[] = [];
      const lines: MeatSaleLine[] = [];
      for (const item of parsed.data.items) {
        const product = productByNumber.get(item.itemNumber);
        if (!product) {
          throw new MeatSalesActionError("تعذر العثور على صنف الفاتورة.");
        }
        const lineTotal = item.price * item.quantity;
        const balanceAfter =
          (balances.get(item.itemNumber) ?? 0) - item.quantity;
        balances.set(item.itemNumber, balanceAfter);
        const [line] = await transaction
          .insert(meatSalesInvoiceLines)
          .values({
            itemCategory: product.itemCategory,
            price: item.price,
            quantity: item.quantity,
            total: lineTotal,
            saleDate: parsed.data.saleDate,
            invoiceNumber: header.invoiceNumber,
            refrigeratorItemNumber: item.itemNumber,
          })
          .returning({ id: meatSalesInvoiceLines.id });
        if (!line) {
          throw new MeatSalesActionError("تعذر حفظ أحد بنود فاتورة اللحوم.");
        }

        const [stockMovement] = await transaction
          .insert(refrigeratorStockLedger)
          .values({
            itemCategory: product.itemCategory,
            price: item.price,
            total: lineTotal,
            outgoing: item.quantity,
            outgoingDate: parsed.data.saleDate,
            issuePermitNumber: parsed.data.issuePermitNumber,
            recipient: parsed.data.beneficiary,
            itemNumber: item.itemNumber,
            direction: "out",
            createdBy: session.user.id,
          })
          .returning({ id: refrigeratorStockLedger.id });
        if (!stockMovement) {
          throw new MeatSalesActionError("تعذر خصم الصنف من مخزون الثلاجة.");
        }
        await transaction
          .insert(meatSaleStockMovementLinks)
          .values({ invoiceLineId: line.id, movementId: stockMovement.id });
        movements.push({
          id: stockMovement.id,
          itemNumber: item.itemNumber,
          itemCategory: product.itemCategory,
          direction: "out",
          quantity: null,
          price: item.price,
          total: lineTotal,
          outgoing: item.quantity,
          receivedDate: null,
          outgoingDate: parsed.data.saleDate,
          issuePermitNumber: parsed.data.issuePermitNumber,
          recipient: parsed.data.beneficiary,
          needsReview: false,
          voided: false,
          voidReason: "",
        });
        lines.push({
          id: line.id,
          itemCategory: product.itemCategory,
          price: item.price,
          quantity: item.quantity,
          total: lineTotal,
          refrigeratorItemNumber: item.itemNumber,
          movementId: stockMovement.id,
        });
      }

      const [payment] = await transaction
        .insert(meatSalePayments)
        .values({
          invoiceNumber: header.invoiceNumber,
          amount: total,
          paymentDate: parsed.data.saleDate,
          createdBy: session.user.id,
        })
        .returning({
          id: meatSalePayments.id,
          kind: meatSalePayments.kind,
          amount: meatSalePayments.amount,
          paymentDate: meatSalePayments.paymentDate,
        });
      if (!payment) {
        throw new MeatSalesActionError("تعذر تسجيل سداد فاتورة اللحوم.");
      }
      const invoice: MeatSaleInvoice = {
        invoiceNumber: header.invoiceNumber,
        saleDate: parsed.data.saleDate,
        issuePermitNumber: parsed.data.issuePermitNumber,
        beneficiary: parsed.data.beneficiary,
        lines,
        subtotal,
        discount,
        total,
        paid: total,
        voided: false,
        voidReason: "",
        payments: [payment],
      };
      return { invoice, movements } as const;
    });
    if ("error" in result && typeof result.error === "string") {
      return { ok: false, error: result.error };
    }
    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "create",
      entity: "meatSalesInvoices",
      entityId: result.invoice.invoiceNumber,
      metadata: { fields: "saleDate,items,discount" },
    });
    return {
      ok: true,
      invoice: result.invoice,
      movements: result.movements,
    };
  } catch (error) {
    if (error instanceof MeatSalesActionError) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

export async function updateMeatSaleAction(
  input: unknown,
): Promise<
  | {
      ok: true;
      invoice: MeatSaleInvoice;
      movements: RefrigeratorMovement[];
      removedMovementIds: number[];
    }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageMeatSales");
  const parsed = updateSaleSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "راجع التاريخ والمستفيد وبنود الفاتورة." };
  }

  const database = getDatabase();
  try {
    const result = await database.transaction(async (transaction) => {
      const [invoiceRow] = await transaction
        .select({ invoiceNumber: meatSalesInvoices.invoiceNumber })
        .from(meatSalesInvoices)
        .where(
          eq(meatSalesInvoices.invoiceNumber, parsed.data.invoiceNumber),
        )
        .limit(1)
        .for("update");
      if (!invoiceRow) {
        return { error: "لم يتم العثور على الفاتورة." } as const;
      }

      const [existingVoid] = await transaction
        .select({ invoiceNumber: meatSaleVoids.invoiceNumber })
        .from(meatSaleVoids)
        .where(eq(meatSaleVoids.invoiceNumber, invoiceRow.invoiceNumber))
        .limit(1);
      if (existingVoid) {
        return {
          error: "لا يمكن تعديل فاتورة ملغاة. أعد تسجيلها كفاتورة جديدة.",
        } as const;
      }

      const existingLines = await transaction
        .select({
          lineId: meatSalesInvoiceLines.id,
          itemNumber: meatSalesInvoiceLines.refrigeratorItemNumber,
          movementId: meatSaleStockMovementLinks.movementId,
        })
        .from(meatSalesInvoiceLines)
        .leftJoin(
          meatSaleStockMovementLinks,
          eq(
            meatSaleStockMovementLinks.invoiceLineId,
            meatSalesInvoiceLines.id,
          ),
        )
        .where(eq(meatSalesInvoiceLines.invoiceNumber, invoiceRow.invoiceNumber));
      const oldMovementIds = existingLines.flatMap((line) =>
        line.movementId === null ? [] : [line.movementId],
      );
      const oldItemNumbers = existingLines.map((line) => line.itemNumber);
      const newItemNumbers = parsed.data.items.map((item) => item.itemNumber);
      const itemNumbers = [
        ...new Set([...oldItemNumbers, ...newItemNumbers]),
      ].sort((left, right) => left - right);

      const products = await transaction
        .select({
          itemNumber: refrigeratorItems.itemNumber,
          itemCategory: refrigeratorItems.itemCategory,
        })
        .from(refrigeratorItems)
        .where(inArray(refrigeratorItems.itemNumber, itemNumbers))
        .orderBy(refrigeratorItems.itemNumber)
        .for("update");
      if (products.length !== itemNumbers.length) {
        return { error: "لم يتم العثور على أحد أصناف الثلاجة." } as const;
      }
      const productByNumber = new Map(
        products.map((product) => [product.itemNumber, product]),
      );

      const paymentRows = await transaction
        .select({
          id: meatSalePayments.id,
          kind: meatSalePayments.kind,
          amount: meatSalePayments.amount,
          paymentDate: meatSalePayments.paymentDate,
        })
        .from(meatSalePayments)
        .where(eq(meatSalePayments.invoiceNumber, invoiceRow.invoiceNumber))
        .orderBy(meatSalePayments.id);
      const netPaid = paymentRows.reduce(
        (sum, payment) =>
          sum + (payment.kind === "payment" ? payment.amount : -payment.amount),
        0,
      );

      const subtotal = parsed.data.items.reduce(
        (sum, item) => sum + item.price * item.quantity,
        0,
      );
      if (!Number.isFinite(subtotal) || subtotal <= 0) {
        return { error: "إجمالي الفاتورة غير صالح." } as const;
      }
      const discount = parsed.data.discount;
      if (discount > subtotal + 1e-9) {
        return { error: "الخصم أكبر من إجمالي الفاتورة." } as const;
      }
      const total = subtotal - discount;
      if (!Number.isFinite(total) || total <= 0) {
        return { error: "صافي الفاتورة بعد الخصم غير صالح." } as const;
      }
      if (parsed.data.paid > total + 1e-9) {
        return {
          error: "المبلغ المسدد أكبر من صافي الفاتورة المستحقة.",
        } as const;
      }

      const lineIds = existingLines.map((line) => line.lineId);
      if (lineIds.length) {
        await transaction
          .delete(meatSaleStockMovementLinks)
          .where(inArray(meatSaleStockMovementLinks.invoiceLineId, lineIds));
      }
      await transaction
        .delete(meatSalesInvoiceLines)
        .where(
          eq(meatSalesInvoiceLines.invoiceNumber, invoiceRow.invoiceNumber),
        );
      if (oldMovementIds.length) {
        await transaction
          .delete(refrigeratorStockVoids)
          .where(inArray(refrigeratorStockVoids.movementId, oldMovementIds));
        await transaction
          .delete(refrigeratorStockLedger)
          .where(inArray(refrigeratorStockLedger.id, oldMovementIds));
      }

      await transaction
        .update(meatSalesInvoices)
        .set({
          saleDate: parsed.data.saleDate,
          issuePermitNumber: parsed.data.issuePermitNumber,
          beneficiary: parsed.data.beneficiary,
          discount,
        })
        .where(
          eq(meatSalesInvoices.invoiceNumber, invoiceRow.invoiceNumber),
        );

      const ledger = await transaction
        .select({
          itemNumber: refrigeratorStockLedger.itemNumber,
          quantity: refrigeratorStockLedger.quantity,
          outgoing: refrigeratorStockLedger.outgoing,
        })
        .from(refrigeratorStockLedger)
        .leftJoin(
          refrigeratorStockVoids,
          eq(
            refrigeratorStockVoids.movementId,
            refrigeratorStockLedger.id,
          ),
        )
        .where(
          and(
            inArray(refrigeratorStockLedger.itemNumber, newItemNumbers),
            isNull(refrigeratorStockVoids.movementId),
            eq(refrigeratorStockLedger.needsReview, false),
          ),
        );
      const balances = new Map<number, number>();
      for (const movement of ledger) {
        balances.set(
          movement.itemNumber,
          (balances.get(movement.itemNumber) ?? 0) +
            (movement.quantity ?? 0) -
            (movement.outgoing ?? 0),
        );
      }
      const requested = new Map<number, number>();
      for (const item of parsed.data.items) {
        requested.set(
          item.itemNumber,
          (requested.get(item.itemNumber) ?? 0) + item.quantity,
        );
      }
      for (const [itemNumber, quantity] of requested) {
        if (quantity > (balances.get(itemNumber) ?? 0) + 1e-9) {
          return {
            error: `الرصيد المتاح غير كافٍ للصنف ${productByNumber.get(itemNumber)?.itemCategory ?? itemNumber}.`,
          } as const;
        }
      }

      const movements: RefrigeratorMovement[] = [];
      const lines: MeatSaleLine[] = [];
      for (const item of parsed.data.items) {
        const product = productByNumber.get(item.itemNumber);
        if (!product) {
          throw new MeatSalesActionError("تعذر العثور على صنف الفاتورة.");
        }
        const lineTotal = item.price * item.quantity;
        const [line] = await transaction
          .insert(meatSalesInvoiceLines)
          .values({
            itemCategory: product.itemCategory,
            price: item.price,
            quantity: item.quantity,
            total: lineTotal,
            saleDate: parsed.data.saleDate,
            invoiceNumber: invoiceRow.invoiceNumber,
            refrigeratorItemNumber: item.itemNumber,
          })
          .returning({ id: meatSalesInvoiceLines.id });
        if (!line) {
          throw new MeatSalesActionError("تعذر حفظ أحد بنود فاتورة اللحوم.");
        }

        const [stockMovement] = await transaction
          .insert(refrigeratorStockLedger)
          .values({
            itemCategory: product.itemCategory,
            price: item.price,
            total: lineTotal,
            outgoing: item.quantity,
            outgoingDate: parsed.data.saleDate,
            issuePermitNumber: parsed.data.issuePermitNumber,
            recipient: parsed.data.beneficiary,
            itemNumber: item.itemNumber,
            direction: "out",
            createdBy: session.user.id,
          })
          .returning({ id: refrigeratorStockLedger.id });
        if (!stockMovement) {
          throw new MeatSalesActionError("تعذر خصم الصنف من مخزون الثلاجة.");
        }
        await transaction
          .insert(meatSaleStockMovementLinks)
          .values({ invoiceLineId: line.id, movementId: stockMovement.id });
        movements.push({
          id: stockMovement.id,
          itemNumber: item.itemNumber,
          itemCategory: product.itemCategory,
          direction: "out",
          quantity: null,
          price: item.price,
          total: lineTotal,
          outgoing: item.quantity,
          receivedDate: null,
          outgoingDate: parsed.data.saleDate,
          issuePermitNumber: parsed.data.issuePermitNumber,
          recipient: parsed.data.beneficiary,
          needsReview: false,
          voided: false,
          voidReason: "",
        });
        lines.push({
          id: line.id,
          itemCategory: product.itemCategory,
          price: item.price,
          quantity: item.quantity,
          total: lineTotal,
          refrigeratorItemNumber: item.itemNumber,
          movementId: stockMovement.id,
        });
      }

      let adjustment: MeatSalePayment | null = null;
      const paidDifference = parsed.data.paid - netPaid;
      if (Math.abs(paidDifference) > 1e-9) {
        const [createdAdjustment] = await transaction
          .insert(meatSalePayments)
          .values({
            invoiceNumber: invoiceRow.invoiceNumber,
            kind: paidDifference > 0 ? "payment" : "refund",
            amount: Math.abs(paidDifference),
            paymentDate: parsed.data.saleDate,
            createdBy: session.user.id,
          })
          .returning({
            id: meatSalePayments.id,
            kind: meatSalePayments.kind,
            amount: meatSalePayments.amount,
            paymentDate: meatSalePayments.paymentDate,
          });
        if (!createdAdjustment) {
          throw new MeatSalesActionError("تعذر تعديل سداد الفاتورة.");
        }
        adjustment = createdAdjustment;
      }

      const invoice: MeatSaleInvoice = {
        invoiceNumber: invoiceRow.invoiceNumber,
        saleDate: parsed.data.saleDate,
        issuePermitNumber: parsed.data.issuePermitNumber,
        beneficiary: parsed.data.beneficiary,
        lines,
        subtotal,
        discount,
        total,
        paid: parsed.data.paid,
        voided: false,
        voidReason: "",
        payments: adjustment ? [...paymentRows, adjustment] : paymentRows,
      };
      return {
        invoice,
        movements,
        removedMovementIds: oldMovementIds,
      } as const;
    });
    if ("error" in result && typeof result.error === "string") {
      return { ok: false, error: result.error };
    }
    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "update",
      entity: "meatSalesInvoices",
      entityId: result.invoice.invoiceNumber,
      metadata: { fields: "saleDate,items,discount,paid" },
    });
    return {
      ok: true,
      invoice: result.invoice,
      movements: result.movements,
      removedMovementIds: result.removedMovementIds,
    };
  } catch (error) {
    if (error instanceof MeatSalesActionError) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

export async function voidMeatSaleAction(
  invoiceNumberInput: number,
  reasonInput: string,
  confirmRefundInput: boolean,
): Promise<
  { ok: true; refund: MeatSalePayment | null; movementIds: number[] }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageMeatSales");
  const invoiceNumber = z.number().int().positive().safeParse(invoiceNumberInput);
  const reason = z.string().trim().min(1).max(500).safeParse(reasonInput);
  const confirmRefund = z.boolean().safeParse(confirmRefundInput);
  if (!invoiceNumber.success || !reason.success || !confirmRefund.success) {
    return { ok: false, error: "أدخل سبب إلغاء صحيحًا." };
  }

  const database = getDatabase();
  try {
    const result = await database.transaction(async (transaction) => {
      const [invoice] = await transaction
        .select({ invoiceNumber: meatSalesInvoices.invoiceNumber })
        .from(meatSalesInvoices)
        .where(eq(meatSalesInvoices.invoiceNumber, invoiceNumber.data))
        .limit(1)
        .for("update");
      if (!invoice) return { error: "لم يتم العثور على الفاتورة." } as const;

      const [existingVoid] = await transaction
        .select({ invoiceNumber: meatSaleVoids.invoiceNumber })
        .from(meatSaleVoids)
        .where(eq(meatSaleVoids.invoiceNumber, invoice.invoiceNumber))
        .limit(1);
      if (existingVoid) {
        return { error: "تم إلغاء هذه الفاتورة بالفعل." } as const;
      }

      const payments = await transaction
        .select({
          kind: meatSalePayments.kind,
          amount: meatSalePayments.amount,
        })
        .from(meatSalePayments)
        .where(eq(meatSalePayments.invoiceNumber, invoice.invoiceNumber));
      const netPaid = payments.reduce(
        (sum, payment) =>
          sum + (payment.kind === "payment" ? payment.amount : -payment.amount),
        0,
      );
      if (netPaid > 0 && !confirmRefund.data) {
        return {
          error: "أكد رد المبلغ المسدد قبل إلغاء الفاتورة.",
        } as const;
      }

      const movements = await transaction
        .select({
          movementId: meatSaleStockMovementLinks.movementId,
          itemNumber: refrigeratorStockLedger.itemNumber,
        })
        .from(meatSaleStockMovementLinks)
        .innerJoin(
          refrigeratorStockLedger,
          eq(refrigeratorStockLedger.id, meatSaleStockMovementLinks.movementId),
        )
        .innerJoin(
          meatSalesInvoiceLines,
          eq(meatSalesInvoiceLines.id, meatSaleStockMovementLinks.invoiceLineId),
        )
        .where(eq(meatSalesInvoiceLines.invoiceNumber, invoice.invoiceNumber));
      const itemNumbers = [
        ...new Set(movements.map((movement) => movement.itemNumber)),
      ].sort((a, b) => a - b);
      if (itemNumbers.length) {
        const lockedProducts = await transaction
          .select({ itemNumber: refrigeratorItems.itemNumber })
          .from(refrigeratorItems)
          .where(inArray(refrigeratorItems.itemNumber, itemNumbers))
          .orderBy(refrigeratorItems.itemNumber)
          .for("update");
        if (lockedProducts.length !== itemNumbers.length) {
          return {
            error: "تعذر قفل أصناف الثلاجة المرتبطة بالفاتورة.",
          } as const;
        }
      }

      let refund: MeatSalePayment | null = null;
      if (netPaid > 0) {
        const [createdRefund] = await transaction
          .insert(meatSalePayments)
          .values({
            invoiceNumber: invoice.invoiceNumber,
            kind: "refund",
            amount: netPaid,
            paymentDate: new Date().toISOString().slice(0, 10),
            createdBy: session.user.id,
          })
          .returning({
            id: meatSalePayments.id,
            kind: meatSalePayments.kind,
            amount: meatSalePayments.amount,
            paymentDate: meatSalePayments.paymentDate,
          });
        if (!createdRefund) {
          throw new MeatSalesActionError("تعذر تسجيل رد المبلغ.");
        }
        refund = createdRefund;
      }

      const movementIds: number[] = [];
      for (const movement of movements) {
        movementIds.push(movement.movementId);
        const [existingMovementVoid] = await transaction
          .select({ movementId: refrigeratorStockVoids.movementId })
          .from(refrigeratorStockVoids)
          .where(
            eq(refrigeratorStockVoids.movementId, movement.movementId),
          )
          .limit(1);
        if (existingMovementVoid) continue;
        await transaction.insert(refrigeratorStockVoids).values({
          movementId: movement.movementId,
          reason: reason.data,
          voidedBy: session.user.id,
        });
      }
      await transaction.insert(meatSaleVoids).values({
        invoiceNumber: invoice.invoiceNumber,
        reason: reason.data,
        voidedBy: session.user.id,
      });
      return { refund, movementIds } as const;
    });
    if ("error" in result && typeof result.error === "string") {
      return { ok: false, error: result.error };
    }
    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "delete",
      entity: "meatSalesInvoices",
      entityId: invoiceNumber.data,
      metadata: { fields: "voided,reason" },
    });
    return {
      ok: true,
      refund: result.refund,
      movementIds: result.movementIds,
    };
  } catch (error) {
    if (error instanceof MeatSalesActionError) {
      return { ok: false, error: error.message };
    }
    throw error;
  }
}

/**
 * حذف فاتورة بيع لحوم نهائيًا مع مدفوعاتها وسنداتها وحركات الخصم المرتبطة
 * بها. حذف حركات الخصم يعيد الكميات المخصومة تلقائيًا إلى رصيد الثلاجة،
 * لأن الأرصدة تُحسب مباشرة من دفتر حركات الثلاجة.
 */
export async function deleteMeatSaleAction(
  invoiceNumberInput: number,
): Promise<
  | { ok: true; movementIds: number[]; renumbered: SerialNumberChange[] }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canManageMeatSales");
  const invoiceNumber = z
    .number()
    .int()
    .positive()
    .safeParse(invoiceNumberInput);
  if (!invoiceNumber.success) {
    return { ok: false, error: "رقم الفاتورة غير صحيح." };
  }

  const database = getDatabase();
  try {
    const result = await database.transaction(async (transaction) => {
      await lockSerialSequence(transaction, {
        table: "فواتير بيع اللحوم",
        column: "رقم الفاتورة",
      });

      const [invoice] = await transaction
        .select({ invoiceNumber: meatSalesInvoices.invoiceNumber })
        .from(meatSalesInvoices)
        .where(eq(meatSalesInvoices.invoiceNumber, invoiceNumber.data))
        .limit(1)
        .for("update");
      if (!invoice) return { error: "لم يتم العثور على الفاتورة." } as const;

      const lines = await transaction
        .select({
          id: meatSalesInvoiceLines.id,
          itemNumber: meatSalesInvoiceLines.refrigeratorItemNumber,
          movementId: meatSaleStockMovementLinks.movementId,
        })
        .from(meatSalesInvoiceLines)
        .leftJoin(
          meatSaleStockMovementLinks,
          eq(
            meatSaleStockMovementLinks.invoiceLineId,
            meatSalesInvoiceLines.id,
          ),
        )
        .where(
          eq(meatSalesInvoiceLines.invoiceNumber, invoice.invoiceNumber),
        );
      const lineIds = lines.map((line) => line.id);
      const movementIds = [
        ...new Set(
          lines.flatMap((line) =>
            line.movementId === null ? [] : [line.movementId],
          ),
        ),
      ];
      const itemNumbers = [
        ...new Set(lines.map((line) => line.itemNumber)),
      ].sort((left, right) => left - right);

      if (itemNumbers.length) {
        const lockedProducts = await transaction
          .select({ itemNumber: refrigeratorItems.itemNumber })
          .from(refrigeratorItems)
          .where(inArray(refrigeratorItems.itemNumber, itemNumbers))
          .orderBy(refrigeratorItems.itemNumber)
          .for("update");
        if (lockedProducts.length !== itemNumbers.length) {
          return {
            error: "تعذر قفل أصناف الثلاجة المرتبطة بالفاتورة.",
          } as const;
        }
      }

      if (lineIds.length) {
        await transaction
          .delete(meatSaleStockMovementLinks)
          .where(inArray(meatSaleStockMovementLinks.invoiceLineId, lineIds));
      }
      if (movementIds.length) {
        await transaction
          .delete(refrigeratorStockVoids)
          .where(inArray(refrigeratorStockVoids.movementId, movementIds));
      }
      await transaction
        .delete(meatSalePayments)
        .where(eq(meatSalePayments.invoiceNumber, invoice.invoiceNumber));
      await transaction
        .delete(meatSaleVoids)
        .where(eq(meatSaleVoids.invoiceNumber, invoice.invoiceNumber));
      await transaction
        .delete(meatSalesInvoiceLines)
        .where(eq(meatSalesInvoiceLines.invoiceNumber, invoice.invoiceNumber));
      await transaction
        .delete(meatSalesInvoices)
        .where(eq(meatSalesInvoices.invoiceNumber, invoice.invoiceNumber));

      const renumbered = await resequenceAfterDelete(transaction, {
        table: "فواتير بيع اللحوم",
        column: "رقم الفاتورة",
        references: meatInvoiceReferences,
      });

      if (movementIds.length) {
        await transaction
          .delete(refrigeratorStockLedger)
          .where(inArray(refrigeratorStockLedger.id, movementIds));
      }

      return { movementIds, renumbered } as const;
    });

    if ("error" in result && typeof result.error === "string") {
      return { ok: false, error: result.error };
    }

    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "delete",
      entity: "meatSalesInvoices",
      entityId: invoiceNumber.data,
      metadata: { fields: "invoice,lines,payments,stockMovements" },
    });

    return {
      ok: true,
      movementIds: result.movementIds,
      renumbered: result.renumbered,
    };
  } catch (error) {
    if (error instanceof MeatSalesActionError) {
      return { ok: false, error: error.message };
    }
    return {
      ok: false,
      error: "تعذر حذف الفاتورة. تحقق من الصلاحيات وحاول مرة أخرى.",
    };
  }
}
