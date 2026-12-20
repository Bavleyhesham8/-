"use server";

import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDatabase } from "@/db";
import {
  canteenIssueLines,
  canteenIssueVouchers,
  canteenProducts,
  canteenStockLedger,
  canteenStockMovementLinks,
  canteenStockVoids,
  alternateInvoiceCategories,
  invoiceCategories,
  invoiceStockMovementLinks,
  residentInvoiceLines,
  residentInvoicePayments,
  residentInvoiceVoids,
  residentInvoices,
  residentPurchases,
  residents,
} from "@/db/schema";
import { requireStaffPermission } from "@/lib/auth-session";
import { recordAuditEvent } from "@/lib/audit-log";
import { canteenLedgerBalanceUpdate } from "@/lib/canteen-ledger-balance";
import {
  lockSerialSequence,
  resequenceAfterDelete,
  residentInvoiceReferences,
} from "@/lib/resequence";
import type { SerialNumberChange } from "@/lib/serial-number-remap";
import type { CanteenMovement } from "@/lib/canteen-types";
import type {
  CanteenSalesItem,
  InvoiceCategory,
  InvoicePayment,
  ResidentInvoice,
} from "@/lib/canteen-sales-types";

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

const purchaseSchema = z.object({
  id: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(1).max(160),
  price: z.number().finite().min(0).max(1_000_000_000),
  barcode: z.string().trim().max(120).optional().default(""),
  addToResidentAccount: z.boolean(),
  canteenItemNumber: z.number().int().positive().nullable(),
  categoryId: z.number().int().positive(),
});

const categorySchema = z.object({
  id: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(1).max(120),
});

const invoiceSchema = z.object({
  saleType: z.enum(["resident", "cash"]),
  residentId: z.string().uuid().nullable(),
  invoiceDate: dateSchema,
  initialPayment: z.number().finite().min(0).max(1_000_000_000),
  items: z
    .array(
      z.object({
        catalogId: z.number().int().positive(),
        quantity: z.number().finite().positive().max(1_000_000),
        categoryId: z.number().int().positive().nullable(),
        alternateCategory: z.string().trim().max(120),
      }),
    )
    .min(1)
    .max(100),
});

class CanteenSalesActionError extends Error {}

function dayAndMonth(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return {
    day: new Intl.DateTimeFormat("ar-EG", {
      weekday: "long",
      timeZone: "UTC",
    }).format(date),
    month: new Intl.DateTimeFormat("ar-EG", {
      month: "long",
      timeZone: "UTC",
    }).format(date),
  };
}

export async function saveCanteenSalesItemAction(
  input: unknown,
): Promise<
  { ok: true; item: CanteenSalesItem }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canIssueInvoices");
  const parsed = purchaseSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "راجع اسم الصنف والسعر وبيانات المخزون." };
  }
  const name = parsed.data.name.normalize("NFC");
  const barcode = (parsed.data.barcode ?? "").trim();
  const database = getDatabase();
  const [category] = await database
    .select({ id: invoiceCategories.id, name: invoiceCategories.name })
    .from(invoiceCategories)
    .where(eq(invoiceCategories.id, parsed.data.categoryId))
    .limit(1);
  if (!category) {
    return { ok: false, error: "اختر فئة صالحة للصنف." };
  }
  const id = parsed.data.id ?? null;

  try {
    const result = await database.transaction(async (transaction) => {
      const [existingPurchase] = id === null
        ? []
        : await transaction
            .select({ itemName: residentPurchases.itemName })
            .from(residentPurchases)
            .where(eq(residentPurchases.id, id))
            .limit(1)
            .for("update");
      if (id !== null && !existingPurchase) {
        return { error: "لم يتم العثور على صنف المشتريات." } as const;
      }
      const previousName = existingPurchase?.itemName ?? name;

      let canteenItemNumber = parsed.data.canteenItemNumber;
      let linkedProductNumber: number | null = null;

      if (canteenItemNumber !== null) {
        const [product] = await transaction
          .select({ itemNumber: canteenProducts.itemNumber })
          .from(canteenProducts)
          .where(eq(canteenProducts.itemNumber, canteenItemNumber))
          .limit(1)
          .for("update");
        if (!product) {
          return {
            error: "لم يتم العثور على صنف المخزون المحدد.",
          } as const;
        }
        linkedProductNumber = product.itemNumber;
      } else {
        const [matched] = await transaction
          .select({ itemNumber: canteenProducts.itemNumber })
          .from(canteenProducts)
          .where(
            sql`lower(trim(${canteenProducts.name})) = lower(trim(${name}))`,
          )
          .limit(1)
          .for("update");
        if (matched) {
          canteenItemNumber = matched.itemNumber;
          linkedProductNumber = matched.itemNumber;
        } else {
          // دليل واحد للكانتين: أي صنف بيع جديد يُنشأ له صنف مخزون مقابل
          // بالاسم والسعر نفسه، حتى لا تظهر أصناف بيع بلا رصيد أو ارتباط.
          const [createdProduct] = await transaction
            .insert(canteenProducts)
            .values({
              name,
              price: parsed.data.price,
              needsReview: false,
            })
            .returning({ itemNumber: canteenProducts.itemNumber });
          if (!createdProduct) {
            return { error: "تعذر إنشاء صنف المخزون المرتبط." } as const;
          }
          canteenItemNumber = createdProduct.itemNumber;
          linkedProductNumber = createdProduct.itemNumber;
        }
      }

      if (linkedProductNumber !== null) {
        if (barcode) {
          const [barcodeConflict] = await transaction
            .select({ itemNumber: canteenProducts.itemNumber })
            .from(canteenProducts)
            .where(
              and(
                eq(canteenProducts.barcode, barcode),
                ne(canteenProducts.itemNumber, linkedProductNumber),
              ),
            )
            .limit(1);
          if (barcodeConflict) {
            return {
              error: "الباركود مستخدم بالفعل في صنف مخزون آخر.",
            } as const;
          }
        }
        const [productNameConflict] = await transaction
          .select({ itemNumber: canteenProducts.itemNumber })
          .from(canteenProducts)
          .where(
            and(
              sql`lower(trim(${canteenProducts.name})) = lower(trim(${name}))`,
              ne(canteenProducts.itemNumber, linkedProductNumber),
            ),
          )
          .limit(1);
        if (productNameConflict) {
          return {
            error: "اسم الصنف مستخدم في صنف مخزون آخر.",
          } as const;
        }

        const [existingLink] = await transaction
          .select({
            id: residentPurchases.id,
            itemName: residentPurchases.itemName,
          })
          .from(residentPurchases)
          .where(
            and(
              eq(residentPurchases.canteenItemNumber, linkedProductNumber),
              id === null ? undefined : ne(residentPurchases.id, id),
            ),
          )
          .limit(1)
          .for("update");

        if (existingLink) {
          // صف قديم مكرر بالاسم نفسه: نبقيه غير مرتبط (الفهرس الفريد يسمح
          // بارتباط واحد) لكن نحدّث الاسم والسعر على الصفوف كلها.
          const sameLegacyName =
            parsed.data.canteenItemNumber === null &&
            id !== null &&
            existingLink.itemName.trim().toLowerCase() ===
              name.trim().toLowerCase();
          if (!sameLegacyName) {
            return {
              error:
                "هذا الصنف مرتبط بالفعل بصنف بيع آخر. افصل الارتباط أولًا أو عدّل الصنف المرتبط.",
            } as const;
          }
          canteenItemNumber = null;
        }

        // سعر واسم وباركود صنف البيع هي المصدر الظاهر للمستخدم؛ نعكسها فورًا
        // على صنف المخزون حتى لا تختلف الشاشات أو الفاتورة عن المعروض.
        await transaction
          .update(canteenProducts)
          .set({ name, price: parsed.data.price, barcode, needsReview: false })
          .where(eq(canteenProducts.itemNumber, linkedProductNumber));
      } else {
        if (barcode) {
          const [stockBarcodeConflict] = await transaction
            .select({ itemNumber: canteenProducts.itemNumber })
            .from(canteenProducts)
            .where(eq(canteenProducts.barcode, barcode))
            .limit(1);
          if (stockBarcodeConflict) {
            return {
              error: "الباركود مستخدم بالفعل في صنف مخزون.",
            } as const;
          }
          const [salesBarcodeConflict] = await transaction
            .select({ id: residentPurchases.id })
            .from(residentPurchases)
            .where(
              id === null
                ? eq(residentPurchases.barcode, barcode)
                : and(
                    eq(residentPurchases.barcode, barcode),
                    ne(residentPurchases.id, id),
                  ),
            )
            .limit(1);
          if (salesBarcodeConflict) {
            return {
              error: "الباركود مستخدم بالفعل في صنف آخر.",
            } as const;
          }
        }
        const [duplicate] = await transaction
          .select({ id: residentPurchases.id })
          .from(residentPurchases)
          .where(
            id === null
              ? eq(residentPurchases.itemName, name)
              : and(
                  eq(residentPurchases.itemName, name),
                  ne(residentPurchases.id, id),
                ),
          )
          .limit(1);
        if (duplicate) {
          return { error: "اسم الصنف مسجل بالفعل." } as const;
        }
      }

      const values = {
        itemName: name,
        price: parsed.data.price,
        barcode,
        addToResidentAccount: parsed.data.addToResidentAccount,
        canteenItemNumber,
        categoryId: parsed.data.categoryId,
        needsReview: false,
      };
      const [saved] = id === null
        ? await transaction.insert(residentPurchases)
            .values({ ...values, createdBy: session.user.id })
            .returning({
              id: residentPurchases.id,
              name: residentPurchases.itemName,
              price: residentPurchases.price,
              barcode: residentPurchases.barcode,
              addToResidentAccount: residentPurchases.addToResidentAccount,
              canteenItemNumber: residentPurchases.canteenItemNumber,
              categoryId: residentPurchases.categoryId,
              needsReview: residentPurchases.needsReview,
            })
        : await transaction.update(residentPurchases)
            .set(values)
            .where(eq(residentPurchases.id, id))
            .returning({
              id: residentPurchases.id,
              name: residentPurchases.itemName,
              price: residentPurchases.price,
              barcode: residentPurchases.barcode,
              addToResidentAccount: residentPurchases.addToResidentAccount,
              canteenItemNumber: residentPurchases.canteenItemNumber,
              categoryId: residentPurchases.categoryId,
              needsReview: residentPurchases.needsReview,
            });
      if (!saved) {
        return { error: "اسم الصنف مستخدم بالفعل." } as const;
      }

      if (linkedProductNumber !== null) {
        // الصفوف المكررة القديمة تبقى ظاهرة بنفس الاسم والسعر بدلًا من
        // قيمة قديمة مختلفة، مع عدم المساس بارتباطها.
        await transaction
          .update(residentPurchases)
          .set({ itemName: name, price: parsed.data.price, barcode })
          .where(
            and(
              ne(residentPurchases.id, saved.id),
              or(
                sql`lower(trim(${residentPurchases.itemName})) = lower(trim(${previousName}))`,
                sql`lower(trim(${residentPurchases.itemName})) = lower(trim(${name}))`,
              ),
            ),
          );
      }
      return { saved, linkedProductNumber };
    });

    if ("error" in result && typeof result.error === "string") {
      return { ok: false, error: result.error };
    }

    await recordAuditEvent({
      actorUserId: session.user.id,
      action: id === null ? "create" : "update",
      entity: "residentPurchases",
      entityId: result.saved.id,
      metadata: {
        fields:
          "itemName,price,addToResidentAccount,canteenItemNumber,categoryId",
      },
    });
    if (result.linkedProductNumber !== null) {
      await recordAuditEvent({
        actorUserId: session.user.id,
        action: "update",
        entity: "canteenProducts",
        entityId: result.linkedProductNumber,
        metadata: { fields: "name,price", source: "residentPurchases" },
      });
    }
    return {
      ok: true,
      item: { ...result.saved, categoryName: category.name },
    };
  } catch {
    return {
      ok: false,
      error: "تعذر حفظ صنف المشتريات. حاول مرة أخرى.",
    };
  }
}

export async function deleteCanteenSalesItemAction(
  idInput: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requireStaffPermission("canIssueInvoices");
  const id = z.number().int().positive().safeParse(idInput);
  if (!id.success) return { ok: false, error: "معرّف الصنف غير صالح." };

  const database = getDatabase();
  const [reference] = await database
    .select({ id: residentInvoiceLines.id })
    .from(residentInvoiceLines)
    .where(eq(residentInvoiceLines.purchaseId, id.data))
    .limit(1);
  if (reference) {
    return {
      ok: false,
      error: "لا يمكن حذف الصنف لارتباطه بحركات بيع مسجلة.",
    };
  }

  const [deleted] = await database
    .delete(residentPurchases)
    .where(eq(residentPurchases.id, id.data))
    .returning({ id: residentPurchases.id });
  if (!deleted) return { ok: false, error: "لم يتم العثور على الصنف." };

  await recordAuditEvent({
    actorUserId: session.user.id,
    action: "delete",
    entity: "residentPurchases",
    entityId: deleted.id,
    metadata: { fields: "itemName" },
  });
  return { ok: true };
}

export async function saveInvoiceCategoryAction(
  input: unknown,
): Promise<
  { ok: true; category: InvoiceCategory }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canIssueInvoices");
  const parsed = categorySchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "أدخل اسمًا صحيحًا للفئة." };
  }
  const name = parsed.data.name.normalize("NFC");
  const database = getDatabase();
  const id = parsed.data.id ?? null;
  const [created] = id === null ? await database
    .insert(invoiceCategories)
    .values({ name })
    .onConflictDoNothing()
    .returning({ id: invoiceCategories.id, name: invoiceCategories.name })
    : await database.update(invoiceCategories).set({ name })
      .where(eq(invoiceCategories.id, id))
      .returning({ id: invoiceCategories.id, name: invoiceCategories.name });
  if (!created) {
    return { ok: false, error: "اسم الفئة مستخدم بالفعل." };
  }
  await recordAuditEvent({
    actorUserId: session.user.id,
    action: id === null ? "create" : "update",
    entity: "invoiceCategories",
    entityId: created.id,
    metadata: { fields: "name" },
  });
  return { ok: true, category: created };
}

export async function deleteInvoiceCategoryAction(
  idInput: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await requireStaffPermission("canIssueInvoices");
  const id = z.number().int().positive().safeParse(idInput);
  if (!id.success) return { ok: false, error: "معرّف الفئة غير صالح." };

  const database = getDatabase();
  const [itemReference] = await database
    .select({ id: residentPurchases.id })
    .from(residentPurchases)
    .where(eq(residentPurchases.categoryId, id.data))
    .limit(1);
  if (itemReference) {
    return {
      ok: false,
      error: "لا يمكن حذف الفئة لارتباطها بأصناف بيع.",
    };
  }
  const [lineReference] = await database
    .select({ id: residentInvoiceLines.id })
    .from(residentInvoiceLines)
    .where(eq(residentInvoiceLines.categoryId, id.data))
    .limit(1);
  if (lineReference) {
    return {
      ok: false,
      error: "لا يمكن حذف الفئة لارتباطها بحركات بيع مسجلة.",
    };
  }

  const [deleted] = await database
    .delete(invoiceCategories)
    .where(eq(invoiceCategories.id, id.data))
    .returning({ id: invoiceCategories.id });
  if (!deleted) return { ok: false, error: "لم يتم العثور على الفئة." };

  await recordAuditEvent({
    actorUserId: session.user.id,
    action: "delete",
    entity: "invoiceCategories",
    entityId: deleted.id,
    metadata: { fields: "name" },
  });
  return { ok: true };
}

export async function createResidentInvoiceAction(
  input: unknown,
): Promise<
  { ok: true; invoice: ResidentInvoice; stockMovements: CanteenMovement[] }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canIssueInvoices");
  const parsed = invoiceSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "راجع نوع الحركة والتاريخ والأصناف." };
  }
  if (
    (parsed.data.saleType === "resident" && !parsed.data.residentId) ||
    (parsed.data.saleType === "cash" && parsed.data.residentId)
  ) {
    return { ok: false, error: "اختيار النزيل لا يطابق نوع الحركة." };
  }

  const database = getDatabase();
  try {
    const result = await database.transaction(async (transaction) => {
    const purchaseRows = await transaction
      .select({
        id: residentPurchases.id,
        name: residentPurchases.itemName,
        price: residentPurchases.price,
        canteenItemNumber: residentPurchases.canteenItemNumber,
      })
      .from(residentPurchases)
      .where(
        inArray(
          residentPurchases.id,
          parsed.data.items.map((item) => item.catalogId),
        ),
      )
      .orderBy(residentPurchases.id)
      .for("update");

    const allCanteenProducts = await transaction
      .select({
        itemNumber: canteenProducts.itemNumber,
        name: canteenProducts.name,
      })
      .from(canteenProducts);
    const canteenByNumber = new Map(allCanteenProducts.map((p) => [p.itemNumber, p]));
    const canteenByName = new Map(
      allCanteenProducts.map((p) => [p.name.trim().toLowerCase(), p]),
    );

    const catalogRows = purchaseRows.map((p) => {
      const matchedByNumber = p.canteenItemNumber
        ? canteenByNumber.get(p.canteenItemNumber)
        : undefined;
      const matchedByName = canteenByName.get(p.name.trim().toLowerCase());
      const linkedProduct = matchedByNumber ?? matchedByName;

      // السعر المعروض في نموذج البيع هو سعر صنف المشتريات نفسه، ويُحفظ في
      // الفاتورة كما ظهر للمستخدم. لا نستبدله بسعر المخزون حتى لا تختلف
      // الفاتورة عن السعر الذي تمت به الحركة.
      const effectiveItemNumber =
        linkedProduct?.itemNumber ?? p.canteenItemNumber;

      return {
        id: p.id,
        name: p.name,
        price: p.price,
        canteenItemNumber: effectiveItemNumber,
      };
    });
    const catalogById = new Map(catalogRows.map((item) => [item.id, item]));
    if (catalogById.size !== new Set(parsed.data.items.map((item) => item.catalogId)).size) {
      return { error: "لم يتم العثور على أحد أصناف الحركة." } as const;
    }

    const items = parsed.data.items.map((inputItem) => {
      const catalog = catalogById.get(inputItem.catalogId)!;
      const total = catalog.price * inputItem.quantity;
      return {
        ...inputItem,
        name: catalog.name,
        unitPrice: catalog.price,
        total,
        canteenItemNumber: catalog.canteenItemNumber,
        categoryText: inputItem.alternateCategory,
        validTotal: Number.isFinite(total) && total > 0,
      };
    });
    if (items.some((item) => !item.validTotal)) {
      return {
        error: "تحقق من صحة السعر والكمية في كل بند.",
      } as const;
    }
    const total = items.reduce((sum, item) => sum + item.total, 0);
    if (parsed.data.initialPayment > total + 1e-9) {
      return { error: "الدفعة الأولى أكبر من إجمالي الحركة." } as const;
    }
    if (
      parsed.data.saleType === "cash" &&
      Math.abs(parsed.data.initialPayment - total) > 1e-9
    ) {
      return { error: "يجب تسجيل قيمة الحركة النقدية كاملة عند البيع." } as const;
    }

    let residentName = "";
    if (parsed.data.residentId) {
      const [resident] = await transaction
        .select({ id: residents.id, name: residents.name })
        .from(residents)
        .where(eq(residents.id, parsed.data.residentId))
        .limit(1);
      if (!resident) return { error: "لم يتم العثور على النزيل." } as const;
      residentName = resident.name;
    }

    const categoryIds = [
      ...new Set(
        items.flatMap((item) => (item.categoryId ? [item.categoryId] : [])),
      ),
    ];
    if (categoryIds.length) {
      const foundCategories = await transaction
        .select({ id: invoiceCategories.id })
        .from(invoiceCategories)
        .where(inArray(invoiceCategories.id, categoryIds));
      if (foundCategories.length !== categoryIds.length) {
        return { error: "تعذر العثور على فئة أحد بنود الحركة." } as const;
      }
    }

    const alternateCategoryNames = [
      ...new Set(
        items.flatMap((item) =>
          item.alternateCategory ? [item.alternateCategory] : [],
        ),
      ),
    ];
    if (alternateCategoryNames.length) {
      const foundAlternateCategories = await transaction
        .select({ name: alternateInvoiceCategories.name })
        .from(alternateInvoiceCategories)
        .where(
          inArray(
            alternateInvoiceCategories.name,
            alternateCategoryNames,
          ),
        )
        .for("update");
      const foundNames = new Set(
        foundAlternateCategories.flatMap((category) =>
          category.name ? [category.name] : [],
        ),
      );
      if (alternateCategoryNames.some((name) => !foundNames.has(name))) {
        return {
          error: "اختر الفئه من قائمة البيانات المرجعية.",
        } as const;
      }
    }

    const stockItemNumbers = [
      ...new Set(
        items.flatMap((item) =>
          item.canteenItemNumber === null ? [] : [item.canteenItemNumber],
        ),
      ),
    ].sort((a, b) => a - b);
    const stockBalances = new Map<number, number>();
    if (stockItemNumbers.length) {
      const lockedProducts = await transaction
        .select({ itemNumber: canteenProducts.itemNumber })
        .from(canteenProducts)
        .where(inArray(canteenProducts.itemNumber, stockItemNumbers))
        .orderBy(canteenProducts.itemNumber)
        .for("update");
      if (lockedProducts.length !== stockItemNumbers.length) {
        return { error: "أحد أصناف البيع غير مرتبط بصنف مخزون صالح." } as const;
      }

      const ledger = await transaction
        .select({
          itemNumber: canteenStockLedger.itemNumber,
          incoming: canteenStockLedger.incoming,
          outgoing: canteenStockLedger.outgoing,
        })
        .from(canteenStockLedger)
        .leftJoin(
          canteenStockVoids,
          eq(canteenStockVoids.movementId, canteenStockLedger.id),
        )
        .where(
          and(
            inArray(canteenStockLedger.itemNumber, stockItemNumbers),
            isNull(canteenStockVoids.movementId),
          ),
        );
      for (const movement of ledger) {
        stockBalances.set(
          movement.itemNumber,
          (stockBalances.get(movement.itemNumber) ?? 0) +
            (movement.incoming ?? 0) -
            (movement.outgoing ?? 0),
        );
      }
      const quantities = new Map<number, number>();
      for (const item of items) {
        if (item.canteenItemNumber === null) continue;
        quantities.set(
          item.canteenItemNumber,
          (quantities.get(item.canteenItemNumber) ?? 0) + item.quantity,
        );
      }
      for (const [itemNumber, quantity] of quantities) {
        if (quantity > (stockBalances.get(itemNumber) ?? 0) + 1e-9) {
          return {
            error: `الرصيد المتاح غير كافٍ للصنف رقم ${itemNumber}.`,
          } as const;
        }
      }
    }

    const [header] = await transaction
      .insert(residentInvoices)
      .values({
        invoiceDate: parsed.data.invoiceDate,
        residentId: parsed.data.residentId,
        saleType: parsed.data.saleType,
        createdBy: session.user.id,
      })
      .returning({ invoiceNumber: residentInvoices.invoiceNumber });
    if (!header) throw new CanteenSalesActionError("تعذر إنشاء الحركة.");

    const dateLabels = dayAndMonth(parsed.data.invoiceDate);
    const rawOutstanding = total - parsed.data.initialPayment;
    const outstanding = Math.abs(rawOutstanding) <= 1e-9 ? 0 : rawOutstanding;
    const lines: ResidentInvoice["lines"] = [];
    const stockMovements: CanteenMovement[] = [];
    for (const item of items) {
      const [line] = await transaction
        .insert(residentInvoiceLines)
        .values({
          balance: outstanding,
          alternateCategory: item.alternateCategory,
          categoryId: item.categoryId,
          itemName: item.name,
          unitPrice: String(item.unitPrice),
          quantity: String(item.quantity),
          total: item.total,
          invoiceDate: parsed.data.invoiceDate,
          dayName: dateLabels.day,
          monthName: dateLabels.month,
          invoiceNumber: header.invoiceNumber,
          purchaseId: item.catalogId,
        })
        .returning({ id: residentInvoiceLines.id });
      if (!line) throw new CanteenSalesActionError("تعذر حفظ أحد بنود الحركة.");
      let stockMovementId: number | null = null;
      if (item.canteenItemNumber !== null) {
        const balanceAfter =
          (stockBalances.get(item.canteenItemNumber) ?? 0) - item.quantity;
        stockBalances.set(item.canteenItemNumber, balanceAfter);
        const [voucher] = await transaction
          .insert(canteenIssueVouchers)
          .values({
            itemNumber: item.canteenItemNumber,
            recipient: residentName || "بيع نقدي",
            itemCategory: item.alternateCategory,
            createdBy: session.user.id,
          })
          .returning({ id: canteenIssueVouchers.id });
        if (!voucher) {
          throw new CanteenSalesActionError("تعذر إنشاء سند صرف للمبيعات.");
        }

        const [movement] = await transaction
          .insert(canteenStockLedger)
          .values({
            balance: balanceAfter,
            outgoing: item.quantity,
            outgoingDate: parsed.data.invoiceDate,
            itemNumber: item.canteenItemNumber,
          })
          .returning({ id: canteenStockLedger.id });
        if (!movement) {
          throw new CanteenSalesActionError("تعذر خصم الصنف من المخزون.");
        }
        stockMovementId = movement.id;

        await transaction.insert(canteenIssueLines).values({
          itemName: item.name,
          balance: balanceAfter,
          outgoing: item.quantity,
          outgoingDate: parsed.data.invoiceDate,
          itemNumber: item.canteenItemNumber,
          voucherId: voucher.id,
        });
        await transaction
          .insert(canteenStockMovementLinks)
          .values({ movementId: movement.id, voucherId: voucher.id });
        await transaction
          .insert(invoiceStockMovementLinks)
          .values({ invoiceLineId: line.id, movementId: movement.id });
        stockMovements.push({
          id: movement.id,
          itemNumber: item.canteenItemNumber,
          itemName: item.name,
          balance: balanceAfter,
          incoming: null,
          incomingDate: null,
          outgoing: item.quantity,
          outgoingDate: parsed.data.invoiceDate,
          recipient: residentName || "بيع نقدي",
          voucherId: voucher.id,
          voided: false,
          voidReason: "",
        });
      }
      lines.push({
        id: line.id,
        itemName: item.name,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
        total: item.total,
        categoryId: item.categoryId,
        alternateCategory: item.alternateCategory,
        stockMovementId,
      });
    }

    const payments: InvoicePayment[] = [];
    if (parsed.data.initialPayment > 0) {
      const [payment] = await transaction
        .insert(residentInvoicePayments)
        .values({
          invoiceNumber: header.invoiceNumber,
          amount: parsed.data.initialPayment,
          paymentDate: parsed.data.invoiceDate,
          createdBy: session.user.id,
        })
        .returning({
          id: residentInvoicePayments.id,
          kind: residentInvoicePayments.kind,
          amount: residentInvoicePayments.amount,
          paymentDate: residentInvoicePayments.paymentDate,
        });
      if (!payment) {
        throw new CanteenSalesActionError("تعذر تسجيل الدفعة الأولى.");
      }
      payments.push(payment);
    }

    return {
      invoice: {
        invoiceNumber: header.invoiceNumber,
        invoiceDate: parsed.data.invoiceDate,
        saleType: parsed.data.saleType,
        residentId: parsed.data.residentId,
        residentName,
        lines,
        payments,
        total,
        paid: parsed.data.initialPayment,
        balance: outstanding,
        voided: false,
        voidReason: "",
      } satisfies ResidentInvoice,
      stockMovements,
    } as const;
    });
    if ("error" in result && typeof result.error === "string") {
      return { ok: false, error: result.error };
    }
    if (!("invoice" in result)) {
      return { ok: false, error: "تعذر إنشاء الحركة." };
    }
    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "create",
      entity: "residentInvoices",
      entityId: result.invoice.invoiceNumber,
      metadata: { fields: "saleType,invoiceDate,items,initialPayment" },
    });
    return {
      ok: true,
      invoice: result.invoice,
      stockMovements: result.stockMovements,
    };
  } catch (error) {
    if (error instanceof CanteenSalesActionError) {
      return { ok: false, error: error.message };
    }
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "تعذر حفظ حركة الكانتين. تحقق من صحة البيانات وصلاحيات الحساب.",
    };
  }
}

export async function recordInvoicePaymentAction(
  invoiceNumberInput: number,
  amountInput: number,
  paymentDateInput: string,
): Promise<
  { ok: true; payment: InvoicePayment; balance: number }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canIssueInvoices");
  const invoiceNumber = z.number().int().positive().safeParse(invoiceNumberInput);
  const amount = z
    .number()
    .finite()
    .positive()
    .max(1_000_000_000)
    .safeParse(amountInput);
  const paymentDate = dateSchema.safeParse(paymentDateInput);
  if (!invoiceNumber.success || !amount.success || !paymentDate.success) {
    return { ok: false, error: "أدخل رقم حركة ومبلغًا وتاريخًا صالحًا." };
  }

  const database = getDatabase();
  try {
    const result = await database.transaction(async (transaction) => {
    const [invoice] = await transaction
      .select({ invoiceNumber: residentInvoices.invoiceNumber })
      .from(residentInvoices)
      .where(eq(residentInvoices.invoiceNumber, invoiceNumber.data))
      .limit(1)
      .for("update");
    if (!invoice) return { error: "لم يتم العثور على الحركة." } as const;

    const [voided] = await transaction
      .select({ invoiceNumber: residentInvoiceVoids.invoiceNumber })
      .from(residentInvoiceVoids)
      .where(eq(residentInvoiceVoids.invoiceNumber, invoice.invoiceNumber))
      .limit(1);
    if (voided) return { error: "لا يمكن السداد على حركة ملغاة." } as const;

    const lines = await transaction
      .select({ total: residentInvoiceLines.total })
      .from(residentInvoiceLines)
      .where(eq(residentInvoiceLines.invoiceNumber, invoice.invoiceNumber));
    const invoiceTotal = lines.reduce((sum, line) => sum + line.total, 0);
    if (!lines.length || invoiceTotal <= 0) {
      return { error: "الحركة لا تحتوي على بنود قابلة للسداد." } as const;
    }
    const payments = await transaction
      .select({
        kind: residentInvoicePayments.kind,
        amount: residentInvoicePayments.amount,
      })
      .from(residentInvoicePayments)
      .where(eq(residentInvoicePayments.invoiceNumber, invoice.invoiceNumber));
    const paid = payments.reduce(
      (sum, payment) =>
        sum + (payment.kind === "payment" ? payment.amount : -payment.amount),
      0,
    );
    const balance = invoiceTotal - paid;
    if (amount.data > balance + 1e-9) {
      return { error: "المبلغ أكبر من الرصيد المستحق." } as const;
    }
    const [payment] = await transaction
      .insert(residentInvoicePayments)
      .values({
        invoiceNumber: invoice.invoiceNumber,
        amount: amount.data,
        paymentDate: paymentDate.data,
        createdBy: session.user.id,
      })
      .returning({
        id: residentInvoicePayments.id,
        kind: residentInvoicePayments.kind,
        amount: residentInvoicePayments.amount,
        paymentDate: residentInvoicePayments.paymentDate,
      });
    if (!payment) {
      throw new CanteenSalesActionError("تعذر تسجيل الدفعة.");
    }

    const rawNextBalance = balance - amount.data;
    const nextBalance =
      Math.abs(rawNextBalance) <= 1e-9 ? 0 : rawNextBalance;
    await transaction
      .update(residentInvoiceLines)
      .set({ balance: nextBalance })
      .where(eq(residentInvoiceLines.invoiceNumber, invoice.invoiceNumber));
    return { payment, balance: nextBalance } as const;
  });
  if ("error" in result && typeof result.error === "string") {
    return { ok: false, error: result.error };
  }
  await recordAuditEvent({
    actorUserId: session.user.id,
    action: "create",
    entity: "residentInvoicePayments",
    entityId: result.payment.id,
    metadata: { fields: "invoiceNumber,amount,paymentDate" },
  });
  return { ok: true, payment: result.payment, balance: result.balance };
  } catch (error) {
  if (error instanceof CanteenSalesActionError) {
    return { ok: false, error: error.message };
  }
  throw error;
  }
}

export async function voidResidentInvoiceAction(
  invoiceNumberInput: number,
  reasonInput: string,
  confirmRefundInput: boolean,
): Promise<
  { ok: true; refund: InvoicePayment | null; movementIds: number[] }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canIssueInvoices");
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
      .select({ invoiceNumber: residentInvoices.invoiceNumber })
      .from(residentInvoices)
      .where(eq(residentInvoices.invoiceNumber, invoiceNumber.data))
      .limit(1)
      .for("update");
    if (!invoice) return { error: "لم يتم العثور على الحركة." } as const;

    const [existingVoid] = await transaction
      .select({ invoiceNumber: residentInvoiceVoids.invoiceNumber })
      .from(residentInvoiceVoids)
      .where(eq(residentInvoiceVoids.invoiceNumber, invoice.invoiceNumber))
      .limit(1);
    if (existingVoid) return { error: "تم إلغاء هذه الحركة بالفعل." } as const;

    const payments = await transaction
      .select({
        kind: residentInvoicePayments.kind,
        amount: residentInvoicePayments.amount,
      })
      .from(residentInvoicePayments)
      .where(eq(residentInvoicePayments.invoiceNumber, invoice.invoiceNumber));
    const netPaid = payments.reduce(
      (sum, payment) =>
        sum + (payment.kind === "payment" ? payment.amount : -payment.amount),
      0,
    );
    if (netPaid > 0 && !confirmRefund.data) {
      return {
        error: "أكد رد المبالغ المسددة قبل إلغاء الحركة.",
      } as const;
    }

    const movements = await transaction
      .select({
        movementId: invoiceStockMovementLinks.movementId,
        itemNumber: canteenStockLedger.itemNumber,
      })
      .from(invoiceStockMovementLinks)
      .innerJoin(
        canteenStockLedger,
        eq(canteenStockLedger.id, invoiceStockMovementLinks.movementId),
      )
      .innerJoin(
        residentInvoiceLines,
        eq(residentInvoiceLines.id, invoiceStockMovementLinks.invoiceLineId),
      )
      .where(eq(residentInvoiceLines.invoiceNumber, invoice.invoiceNumber));
    const itemNumbers = [...new Set(movements.map((movement) => movement.itemNumber))].sort(
      (a, b) => a - b,
    );
    if (itemNumbers.length) {
      const lockedProducts = await transaction
        .select({ itemNumber: canteenProducts.itemNumber })
        .from(canteenProducts)
        .where(inArray(canteenProducts.itemNumber, itemNumbers))
        .orderBy(canteenProducts.itemNumber)
        .for("update");
      if (lockedProducts.length !== itemNumbers.length) {
        return { error: "تعذر قفل أصناف المخزون المرتبطة بالحركة." } as const;
      }
    }

    let refund: InvoicePayment | null = null;
    if (netPaid > 0) {
      const [createdRefund] = await transaction
        .insert(residentInvoicePayments)
        .values({
          invoiceNumber: invoice.invoiceNumber,
          kind: "refund",
          amount: netPaid,
          paymentDate: new Date().toISOString().slice(0, 10),
          createdBy: session.user.id,
        })
        .returning({
          id: residentInvoicePayments.id,
          kind: residentInvoicePayments.kind,
          amount: residentInvoicePayments.amount,
          paymentDate: residentInvoicePayments.paymentDate,
        });
      if (!createdRefund) {
        throw new CanteenSalesActionError("تعذر تسجيل رد المبلغ.");
      }
      refund = createdRefund;
    }

    const movementIds: number[] = [];
    for (const movement of movements) {
      movementIds.push(movement.movementId);
      const [existingMovementVoid] = await transaction
        .select({ movementId: canteenStockVoids.movementId })
        .from(canteenStockVoids)
        .where(eq(canteenStockVoids.movementId, movement.movementId))
        .limit(1);
      if (existingMovementVoid) continue;
      await transaction.insert(canteenStockVoids).values({
        movementId: movement.movementId,
        reason: reason.data,
        voidedBy: session.user.id,
      });
    }

    await transaction.insert(residentInvoiceVoids).values({
      invoiceNumber: invoice.invoiceNumber,
      reason: reason.data,
      voidedBy: session.user.id,
    });
    await transaction
      .update(residentInvoiceLines)
      .set({ balance: 0 })
      .where(eq(residentInvoiceLines.invoiceNumber, invoice.invoiceNumber));
    return { refund, movementIds } as const;
    });
    if ("error" in result && typeof result.error === "string") {
      return { ok: false, error: result.error };
    }
    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "delete",
      entity: "residentInvoices",
      entityId: invoiceNumber.data,
      metadata: { fields: "voided,reason" },
    });
    return {
      ok: true,
      refund: result.refund,
      movementIds: result.movementIds,
    };
  } catch (error) {
    if (error instanceof CanteenSalesActionError) {
      return { ok: false, error: error.message };
    }
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "تعذر حفظ حركة الكانتين. تحقق من صحة البيانات وصلاحيات الحساب.",
    };
  }
}

/**
 * حذف حركة بيع نهائيًا مع كل آثارها: البنود والمدفوعات وسندات الصرف
 * وحركات المخزون المرتبطة بها، ثم إعادة حساب أرصدة الأصناف المتأثرة.
 */
export async function deleteResidentInvoiceAction(
  invoiceNumberInput: number,
): Promise<
  | { ok: true; movementIds: number[]; renumbered: SerialNumberChange[] }
  | { ok: false; error: string }
> {
  const session = await requireStaffPermission("canIssueInvoices");
  const invoiceNumber = z.number().int().positive().safeParse(invoiceNumberInput);
  if (!invoiceNumber.success) {
    return { ok: false, error: "رقم الحركة غير صحيح." };
  }

  const database = getDatabase();
  try {
    const result = await database.transaction(async (transaction) => {
      await lockSerialSequence(transaction, {
        table: "راس الفاتورة",
        column: "رقم الفاتورة",
      });

      const [invoice] = await transaction
        .select({ invoiceNumber: residentInvoices.invoiceNumber })
        .from(residentInvoices)
        .where(eq(residentInvoices.invoiceNumber, invoiceNumber.data))
        .limit(1)
        .for("update");
      if (!invoice) return { error: "لم يتم العثور على الحركة." } as const;

      const lines = await transaction
        .select({ id: residentInvoiceLines.id })
        .from(residentInvoiceLines)
        .where(eq(residentInvoiceLines.invoiceNumber, invoice.invoiceNumber));
      const lineIds = lines.map((line) => line.id);

      const movementLinks = lineIds.length
        ? await transaction
            .select({ movementId: invoiceStockMovementLinks.movementId })
            .from(invoiceStockMovementLinks)
            .where(inArray(invoiceStockMovementLinks.invoiceLineId, lineIds))
        : [];
      const movementIds = [
        ...new Set(movementLinks.map((link) => link.movementId)),
      ];

      const voucherLinks = movementIds.length
        ? await transaction
            .select({ voucherId: canteenStockMovementLinks.voucherId })
            .from(canteenStockMovementLinks)
            .where(inArray(canteenStockMovementLinks.movementId, movementIds))
        : [];
      const voucherIds = [
        ...new Set(voucherLinks.map((link) => link.voucherId)),
      ];

      const itemNumbers = movementIds.length
        ? [
            ...new Set(
              (
                await transaction
                  .select({ itemNumber: canteenStockLedger.itemNumber })
                  .from(canteenStockLedger)
                  .where(inArray(canteenStockLedger.id, movementIds))
              ).map((row) => row.itemNumber),
            ),
          ]
        : [];

      if (itemNumbers.length) {
        const lockedProducts = await transaction
          .select({ itemNumber: canteenProducts.itemNumber })
          .from(canteenProducts)
          .where(inArray(canteenProducts.itemNumber, itemNumbers))
          .orderBy(canteenProducts.itemNumber)
          .for("update");
        if (lockedProducts.length !== itemNumbers.length) {
          return { error: "تعذر قفل أصناف المخزون المرتبطة بالحركة." } as const;
        }
      }

      if (lineIds.length) {
        await transaction
          .delete(invoiceStockMovementLinks)
          .where(inArray(invoiceStockMovementLinks.invoiceLineId, lineIds));
      }
      if (movementIds.length) {
        await transaction
          .delete(canteenStockVoids)
          .where(inArray(canteenStockVoids.movementId, movementIds));
        await transaction
          .delete(canteenStockMovementLinks)
          .where(inArray(canteenStockMovementLinks.movementId, movementIds));
      }
      if (voucherIds.length) {
        await transaction
          .delete(canteenIssueLines)
          .where(inArray(canteenIssueLines.voucherId, voucherIds));
      }
      if (movementIds.length) {
        await transaction
          .delete(canteenStockLedger)
          .where(inArray(canteenStockLedger.id, movementIds));
      }
      if (voucherIds.length) {
        await transaction
          .delete(canteenIssueVouchers)
          .where(inArray(canteenIssueVouchers.id, voucherIds));
      }

      await transaction
        .delete(residentInvoicePayments)
        .where(
          eq(residentInvoicePayments.invoiceNumber, invoice.invoiceNumber),
        );
      await transaction
        .delete(residentInvoiceVoids)
        .where(eq(residentInvoiceVoids.invoiceNumber, invoice.invoiceNumber));
      await transaction
        .delete(residentInvoiceLines)
        .where(eq(residentInvoiceLines.invoiceNumber, invoice.invoiceNumber));
      await transaction
        .delete(residentInvoices)
        .where(eq(residentInvoices.invoiceNumber, invoice.invoiceNumber));

      const renumbered = await resequenceAfterDelete(transaction, {
        table: "راس الفاتورة",
        column: "رقم الفاتورة",
        references: residentInvoiceReferences,
      });

      // إعادة حساب الرصيد بعد الحركة لكل الحركات المتبقية لنفس الصنف.
      for (const itemNumber of itemNumbers) {
        const rows = await transaction
          .select({
            id: canteenStockLedger.id,
            incoming: canteenStockLedger.incoming,
            incomingDate: canteenStockLedger.incomingDate,
            outgoing: canteenStockLedger.outgoing,
            outgoingDate: canteenStockLedger.outgoingDate,
            balance: canteenStockLedger.balance,
          })
          .from(canteenStockLedger)
          .leftJoin(
            canteenStockVoids,
            eq(canteenStockVoids.movementId, canteenStockLedger.id),
          )
          .where(
            and(
              eq(canteenStockLedger.itemNumber, itemNumber),
              isNull(canteenStockVoids.movementId),
            ),
          )
          .orderBy(asc(canteenStockLedger.id));
        let runningBalance = 0;
        for (const row of rows) {
          runningBalance += (row.incoming ?? 0) - (row.outgoing ?? 0);
          if (runningBalance < -1e-9) {
            return {
              error:
                "تعذر إعادة حساب رصيد المخزون بعد الحذف لأن الرصيد سيصبح سالبًا. راجع حركات الصنف.",
            } as const;
          }
          // تنظيف الضوضاء العشرية قرب الصفر حتى لا يرفض قيد الرصيد قيمة سالبة
          // متناهية الصغر مثل ‎-0.0000000001.
          if (Math.abs(runningBalance) <= 1e-9) runningBalance = 0;
          if (Math.abs(runningBalance - row.balance) > 1e-9) {
            // قد تحمل السجلات القديمة صفرًا في الجهة غير المستخدمة، وقيّد
            // اتجاه الحركة يرفض تحديث الرصيد وحده. نطبّع الجهة غير المستخدمة
            // إلى NULL في نفس التحديث حتى ينجح الحذف على البيانات القديمة.
            const update = canteenLedgerBalanceUpdate(row, runningBalance);
            if (update) {
              await transaction
                .update(canteenStockLedger)
                .set(update)
                .where(eq(canteenStockLedger.id, row.id));
            }
          }
        }
      }

      return { movementIds, renumbered } as const;
    });

    if ("error" in result && typeof result.error === "string") {
      return { ok: false, error: result.error };
    }

    await recordAuditEvent({
      actorUserId: session.user.id,
      action: "delete",
      entity: "residentInvoices",
      entityId: invoiceNumber.data,
      metadata: { fields: "invoice,lines,payments,stock" },
    });

    return {
      ok: true,
      movementIds: result.movementIds,
      renumbered: result.renumbered,
    };
  } catch (error) {
    if (error instanceof CanteenSalesActionError) {
      return { ok: false, error: error.message };
    }
    return {
      ok: false,
      error:
        error instanceof Error
          ? error.message
          : "تعذر حذف حركة الكانتين. تحقق من الصلاحيات.",
    };
  }
}
