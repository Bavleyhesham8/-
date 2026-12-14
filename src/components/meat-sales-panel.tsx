"use client";

import SearchableSelect from "@/components/searchable-select";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  createMeatSaleAction,
  deleteMeatSaleAction,
  deleteRefrigeratorProductAction,
  recordRefrigeratorReceiptAction,
  saveRefrigeratorProductAction,
  updateRefrigeratorProductAction,
  updateMeatSaleAction,
  voidMeatSaleAction,
} from "@/app/actions/meat-sales";
import PrintBrand from "@/components/print-brand";
import { formatDate, localDateValue } from "@/lib/date-format";
import { sortByDateKey, useSortPreferences } from "@/lib/sort-preferences";
import {
  buildRemainingSerialNumberMap,
  buildSerialNumberMap,
  remapSerialNumber,
  type SerialNumberChange,
} from "@/lib/serial-number-remap";
import {
  printCurrentView,
  printSingleRecord,
  printThermalReceipt,
} from "@/lib/print";
import {
  filterRefrigeratorInvoices,
  filterRefrigeratorMovements,
  meatSaleRemaining,
  meatSaleStatus,
  summarizeRefrigeratorReport,
} from "@/lib/meat-sales-report-utils";
import type {
  MeatSaleInvoice,
  MeatSaleLine,
  MeatSalePayment,
  MeatSalesBundle,
  RefrigeratorMovement,
} from "@/lib/meat-sales-types";

type Props = {
  sales: MeatSalesBundle;
  persistent: boolean;
  canManage?: boolean;
  initialSection?: string | null;
  onSalesChange: (
    update: (current: MeatSalesBundle) => MeatSalesBundle,
  ) => void;
};

type DraftLine = {
  itemNumber: string;
  price: string;
  quantity: string;
};

type PanelSection =
  | "sale"
  | "stock"
  | "catalog"
  | "history"
  | "report"
  | "balances";

function normalizeSection(value?: string | null): PanelSection {
  return value === "stock" ||
    value === "catalog" ||
    value === "history" ||
    value === "report" ||
    value === "balances"
    ? value
    : "sale";
}

function monthStartValue() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;
}

function firstRecordedDate(sales: MeatSalesBundle) {
  const dates = [
    ...sales.movements.flatMap((movement) => [
      movement.receivedDate,
      movement.outgoingDate,
    ]),
    ...sales.invoices.map((invoice) => invoice.saleDate),
  ].filter((date): date is string => Boolean(date && /^\d{4}-\d{2}-\d{2}$/.test(date)));
  return dates.sort()[0] ?? monthStartValue();
}

const numberFormatter = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 2,
});

function formatOptionalNumber(value: number | null) {
  return value === null ? "—" : numberFormatter.format(value);
}

export default function MeatSalesPanel({
  sales,
  persistent,
  canManage = true,
  initialSection,
  onSalesChange,
}: Props) {
  const [section, setSection] = useState<PanelSection>(() =>
    canManage ? normalizeSection(initialSection) : "history",
  );
  const [reportStartDate, setReportStartDate] = useState(() =>
    firstRecordedDate(sales),
  );
  const [reportEndDate, setReportEndDate] = useState(localDateValue);
  const [appliedReportStartDate, setAppliedReportStartDate] =
    useState(() => firstRecordedDate(sales));
  const [appliedReportEndDate, setAppliedReportEndDate] =
    useState(localDateValue);
  const [reportItemNumber, setReportItemNumber] = useState("all");
  const [appliedReportItemNumber, setAppliedReportItemNumber] = useState("all");
  const [reportError, setReportError] = useState("");

  // يبدأ التقرير افتراضيًا من أول حركة مسجلة. عند إضافة حركة أقدم من ذلك
  // (مثل رصيد افتتاحي بتاريخ سابق) نوسّع المدى تلقائيًا، ما لم يكن المستخدم
  // قد اختار بداية يدوية للتقرير.
  const earliestRecordedDate = firstRecordedDate(sales);
  const previousEarliestRecordedDate = useRef(earliestRecordedDate);
  useEffect(() => {
    const previous = previousEarliestRecordedDate.current;
    previousEarliestRecordedDate.current = earliestRecordedDate;
    if (earliestRecordedDate >= previous) return;
    setReportStartDate((current) =>
      current === previous ? earliestRecordedDate : current,
    );
    setAppliedReportStartDate((current) =>
      current === previous ? earliestRecordedDate : current,
    );
  }, [earliestRecordedDate]);
  const [saleDate, setSaleDate] = useState(localDateValue());
  const [permitNumber, setPermitNumber] = useState("");
  const [beneficiary, setBeneficiary] = useState("");
  const [discount, setDiscount] = useState("0");
  const [draftLines, setDraftLines] = useState<DraftLine[]>([
    { itemNumber: "", price: "", quantity: "1" },
  ]);
  const [productName, setProductName] = useState("");
  const [productPrice, setProductPrice] = useState("");
  const [catalogQuantity, setCatalogQuantity] = useState("0");
  const [receiptItemNumber, setReceiptItemNumber] = useState("");
  const [receiptQuantity, setReceiptQuantity] = useState("");
  const [receiptPrice, setReceiptPrice] = useState("");
  const [receiptDate, setReceiptDate] = useState(localDateValue());
  const [voidTargetId, setVoidTargetId] = useState<number | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [confirmRefund, setConfirmRefund] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [productOpeningDate, setProductOpeningDate] = useState(localDateValue());
  const [editingProductNumber, setEditingProductNumber] = useState<number | null>(null);
  const [editProductName, setEditProductName] = useState("");
  const [editProductPrice, setEditProductPrice] = useState("");
  const [editProductQuantity, setEditProductQuantity] = useState("");
  const [editProductError, setEditProductError] = useState("");
  const [editingInvoiceNumber, setEditingInvoiceNumber] = useState<
    number | null
  >(null);
  const [editSaleDate, setEditSaleDate] = useState("");
  const [editBeneficiary, setEditBeneficiary] = useState("");
  const [editPermitNumber, setEditPermitNumber] = useState("");
  const [editDiscount, setEditDiscount] = useState("0");
  const [editPaid, setEditPaid] = useState("0");
  const [editLines, setEditLines] = useState<DraftLine[]>([]);
  const [editError, setEditError] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const balances = useMemo(() => {
    const result = new Map<number, number>();
    for (const movement of sales.movements) {
      if (movement.voided || movement.needsReview) continue;
      result.set(
        movement.itemNumber,
        (result.get(movement.itemNumber) ?? 0) +
          (movement.quantity ?? 0) -
          (movement.outgoing ?? 0),
      );
    }
    return result;
  }, [sales.movements]);
  function fridgeItemName(movement: RefrigeratorMovement) {
    const product = sales.products.find((entry) => entry.itemNumber === movement.itemNumber);
    const catalogItem = product ? sales.catalog.find((entry) => entry.id === product.catalogId) : null;
    return movement.itemCategory.trim() || product?.itemCategory || catalogItem?.itemCategory || "صنف غير معروف";
  }

  const [sortPrefs] = useSortPreferences();
  const reportMovements = useMemo(
    () =>
      sortByDateKey(
        filterRefrigeratorMovements(sales.movements, {
          startDate: appliedReportStartDate,
          endDate: appliedReportEndDate,
          itemNumber: appliedReportItemNumber,
        }),
        sortPrefs.displayOrder,
        (movement) =>
          (movement.direction === "out"
            ? movement.outgoingDate
            : movement.receivedDate) ??
          movement.outgoingDate ??
          movement.receivedDate ??
          "",
        (movement) => movement.id,
      ),
    [
      sales.movements,
      appliedReportStartDate,
      appliedReportEndDate,
      appliedReportItemNumber,
      sortPrefs.displayOrder,
    ],
  );

  const reportInvoices = useMemo(
    () =>
      sortByDateKey(
        filterRefrigeratorInvoices(sales.invoices, {
          startDate: appliedReportStartDate,
          endDate: appliedReportEndDate,
          itemNumber: appliedReportItemNumber,
        }),
        sortPrefs.displayOrder,
        (invoice) => invoice.saleDate,
        (invoice) => invoice.invoiceNumber,
      ),
    [
      sales.invoices,
      appliedReportStartDate,
      appliedReportEndDate,
      appliedReportItemNumber,
      sortPrefs.displayOrder,
    ],
  );

  const historyInvoices = useMemo(
    () =>
      sortByDateKey(
        sales.invoices,
        sortPrefs.displayOrder,
        (invoice) => invoice.saleDate,
        (invoice) => invoice.invoiceNumber,
      ),
    [sales.invoices, sortPrefs.displayOrder],
  );

  const visibleFridgeMovements = useMemo(
    () =>
      sortByDateKey(
        sales.movements,
        sortPrefs.displayOrder,
        (movement) =>
          (movement.direction === "out"
            ? movement.outgoingDate
            : movement.receivedDate) ??
          movement.outgoingDate ??
          movement.receivedDate ??
          "",
        (movement) => movement.id,
      ),
    [sales.movements, sortPrefs.displayOrder],
  );

  const reportSummary = useMemo(
    () =>
      summarizeRefrigeratorReport(sales.movements, sales.invoices, {
        startDate: appliedReportStartDate,
        endDate: appliedReportEndDate,
        itemNumber: appliedReportItemNumber,
      }),
    [
      sales.movements,
      sales.invoices,
      appliedReportStartDate,
      appliedReportEndDate,
      appliedReportItemNumber,
    ],
  );

  const reportBalances = useMemo(() => {
    const result = new Map<number, number>();
    for (const movement of sales.movements) {
      if (movement.voided) continue;
      result.set(
        movement.itemNumber,
        (result.get(movement.itemNumber) ?? 0) +
          (movement.quantity ?? 0) -
          (movement.outgoing ?? 0),
      );
    }
    return result;
  }, [sales.movements]);

  const balanceRows = useMemo(
    () =>
      sales.products.map((product) => {
        const catalogItem = sales.catalog.find(
          (item) => item.id === product.catalogId,
        );
        let incoming = 0;
        let outgoing = 0;
        for (const movement of sales.movements) {
          if (
            movement.voided ||
            movement.needsReview ||
            movement.itemNumber !== product.itemNumber
          ) {
            continue;
          }
          incoming += movement.quantity ?? 0;
          outgoing += movement.outgoing ?? 0;
        }
        const price = catalogItem?.price ?? 0;
        return {
          product,
          price,
          incoming,
          outgoing,
          remaining: incoming - outgoing,
          incomingValue: incoming * price,
          outgoingValue: outgoing * price,
          remainingValue: (incoming - outgoing) * price,
        };
      }),
    [sales.products, sales.catalog, sales.movements],
  );

  async function saveProductEdit(row: (typeof balanceRows)[number]) {
    setEditProductError("");
    const name = editProductName.trim();
    const price = Number(editProductPrice);
    const quantity = Number(editProductQuantity);
    if (!name || !Number.isFinite(price) || price < 0 || !Number.isFinite(quantity) || quantity < 0) {
      setEditProductError("راجع اسم الصنف والسعر والكمية.");
      return;
    }
    const catalogItem = sales.catalog.find((item) => item.id === row.product.catalogId);
    if (!catalogItem) {
      setEditProductError("تعذر العثور على بيانات الصنف.");
      return;
    }
    setSaving(true);
    try {
      if (persistent) {
        const result = await updateRefrigeratorProductAction({
          catalogId: catalogItem.id,
          itemNumber: row.product.itemNumber,
          itemCategory: name,
          price,
          quantity,
          adjustmentDate: localDateValue(),
        });
        if (!result.ok) {
          setEditProductError(result.error);
          return;
        }
        onSalesChange((current) => ({
          ...current,
          catalog: current.catalog.map((item) => item.id === result.catalogItem.id ? result.catalogItem : item),
          products: current.products.map((item) => item.itemNumber === result.product.itemNumber ? result.product : item),
          movements: result.movement ? [...current.movements, result.movement] : current.movements,
        }));
      } else {
        const difference = quantity - row.remaining;
        const incoming = difference > 0;
        const amount = Math.abs(difference);
        const movement: RefrigeratorMovement | null = amount > 0.000001 ? {
          id: Math.max(0, ...sales.movements.map((item) => item.id)) + 1,
          itemNumber: row.product.itemNumber,
          itemCategory: name,
          direction: incoming ? "in" : "out",
          quantity: incoming ? amount : null,
          outgoing: incoming ? null : amount,
          price,
          total: amount * price,
          receivedDate: incoming ? localDateValue() : null,
          outgoingDate: incoming ? null : localDateValue(),
          issuePermitNumber: null,
          recipient: incoming ? null : "تسوية رصيد",
          needsReview: false,
          voided: false,
          voidReason: "",
        } : null;
        onSalesChange((current) => ({
          ...current,
          catalog: current.catalog.map((item) => item.id === catalogItem.id ? { ...item, itemCategory: name, price } : item),
          products: current.products.map((item) => item.itemNumber === row.product.itemNumber ? { ...item, itemCategory: name } : item),
          movements: movement ? [...current.movements, movement] : current.movements,
        }));
      }
      setEditingProductNumber(null);
    } catch {
      setEditProductError("تعذر حفظ تعديل الصنف.");
    } finally {
      setSaving(false);
    }
  }

  async function removeProduct(input: {
    catalogId: number;
    itemNumber: number | null;
    name: string;
  }) {
    const confirmed = window.confirm(
      `حذف الصنف «${input.name}» نهائيًا من دليل الأصناف والأرصدة؟\n` +
        "ستُحذف أيضًا حركات الوارد والمنصرف المسجلة لهذا الصنف. لا يمكن التراجع.",
    );
    if (!confirmed) return;

    setError("");
    setSaving(true);
    try {
      let renumbered: SerialNumberChange[] = [];
      if (persistent) {
        const result = await deleteRefrigeratorProductAction({
          catalogId: input.catalogId,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        renumbered = result.renumbered;
      } else if (
        input.itemNumber !== null &&
        sales.invoices.some((invoice) =>
          invoice.lines.some(
            (line) => line.refrigeratorItemNumber === input.itemNumber,
          ),
        )
      ) {
        setError(
          "لا يمكن حذف الصنف لارتباطه بفواتير بيع مسجلة. احذف الفواتير المرتبطة أولًا.",
        );
        return;
      }
      const serialMap =
        input.itemNumber === null
          ? new Map<number, number>()
          : persistent
            ? buildSerialNumberMap(renumbered)
            : buildRemainingSerialNumberMap(
                sales.products
                  .filter(
                    (product) => product.itemNumber !== input.itemNumber,
                  )
                  .map((product) => product.itemNumber),
              );

      onSalesChange((current) => ({
        ...current,
        catalog: current.catalog.filter(
          (item) => item.id !== input.catalogId,
        ),
        products: current.products
          .filter(
            (product) =>
              product.catalogId !== input.catalogId &&
              (input.itemNumber === null ||
                product.itemNumber !== input.itemNumber),
          )
          .map((product) => ({
            ...product,
            itemNumber: remapSerialNumber(product.itemNumber, serialMap),
          })),
        movements:
          input.itemNumber === null
            ? current.movements
            : current.movements
                .filter(
                  (movement) =>
                    movement.itemNumber !== input.itemNumber,
                )
                .map((movement) => ({
                  ...movement,
                  itemNumber: remapSerialNumber(
                    movement.itemNumber,
                    serialMap,
                  ),
                })),
        invoices: current.invoices.map((invoice) => ({
          ...invoice,
          lines: invoice.lines.map((line) => ({
            ...line,
            refrigeratorItemNumber: remapSerialNumber(
              line.refrigeratorItemNumber,
              serialMap,
            ),
          })),
        })),
      }));

      if (input.itemNumber !== null) {
        const remapSelection = (current: string) => {
          if (!current || current === "all") return current;
          const value = Number(current);
          if (value === input.itemNumber) return "all";
          const next = remapSerialNumber(value, serialMap);
          return next === value ? current : String(next);
        };
        const remapDraftLine = (line: DraftLine): DraftLine => {
          if (!line.itemNumber) return line;
          const value = Number(line.itemNumber);
          if (value === input.itemNumber) {
            return { ...line, itemNumber: "" };
          }
          const next = remapSerialNumber(value, serialMap);
          return next === value
            ? line
            : { ...line, itemNumber: String(next) };
        };

        if (editingProductNumber === input.itemNumber) {
          setEditingProductNumber(null);
          setEditProductError("");
        } else if (editingProductNumber !== null) {
          setEditingProductNumber(
            remapSerialNumber(editingProductNumber, serialMap),
          );
        }
        setReportItemNumber(remapSelection);
        setAppliedReportItemNumber(remapSelection);
        setReceiptItemNumber((current) => {
          if (!current) return current;
          const value = Number(current);
          if (value === input.itemNumber) return "";
          const next = remapSerialNumber(value, serialMap);
          return next === value ? current : String(next);
        });
        setDraftLines((current) => current.map(remapDraftLine));
        setEditLines((current) => current.map(remapDraftLine));
      }
    } catch {
      setError("تعذر حذف الصنف.");
    } finally {
      setSaving(false);
    }
  }

  function applyReportDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      reportStartDate &&
      reportEndDate &&
      reportStartDate > reportEndDate
    ) {
      setReportError("تاريخ البداية يجب أن يكون قبل تاريخ النهاية.");
      return;
    }
    setReportError("");
    setAppliedReportStartDate(reportStartDate);
    setAppliedReportEndDate(reportEndDate);
    setAppliedReportItemNumber(reportItemNumber);
  }

  const preparedLines = draftLines.map((line) => {
    const itemNumber = Number(line.itemNumber);
    const product = sales.products.find(
      (item) => item.itemNumber === itemNumber,
    );
    const price = Number(line.price);
    const quantity = Number(line.quantity);
    const total = price * quantity;
    return {
      draft: line,
      product,
      price,
      quantity,
      total,
      valid:
        !!product &&
        Number.isFinite(price) &&
        price >= 0 &&
        Number.isFinite(quantity) &&
        quantity > 0 &&
        Number.isFinite(total),
    };
  });
  const subtotal = preparedLines.reduce(
    (sum, line) => sum + (line.valid ? line.total : 0),
    0,
  );
  const discountValue = Number(discount);
  const discountValid =
    Number.isFinite(discountValue) &&
    discountValue >= 0 &&
    discountValue <= subtotal + 1e-9;
  const netTotal = subtotal - (discountValid ? discountValue : 0);
  const canSaveSale =
    !!sales.products.length &&
    preparedLines.every((line) => line.valid) &&
    subtotal > 0 &&
    discountValid &&
    netTotal > 0;

  const preparedEditLines = editLines.map((line) => {
    const itemNumber = Number(line.itemNumber);
    const product = sales.products.find(
      (item) => item.itemNumber === itemNumber,
    );
    const price = Number(line.price);
    const quantity = Number(line.quantity);
    const total = price * quantity;
    return {
      draft: line,
      product,
      price,
      quantity,
      total,
      valid:
        !!product &&
        Number.isFinite(price) &&
        price >= 0 &&
        Number.isFinite(quantity) &&
        quantity > 0 &&
        Number.isFinite(total),
    };
  });
  const editSubtotal = preparedEditLines.reduce(
    (sum, line) => sum + (line.valid ? line.total : 0),
    0,
  );
  const editDiscountValue = Number(editDiscount || "0");
  const editDiscountValid =
    Number.isFinite(editDiscountValue) &&
    editDiscountValue >= 0 &&
    editDiscountValue <= editSubtotal + 1e-9;
  const editNetTotal = editSubtotal - (editDiscountValid ? editDiscountValue : 0);
  const editPaidValue = Number(editPaid || "0");
  const canSaveInvoiceEdit =
    editingInvoiceNumber !== null &&
    !!editSaleDate &&
    !!editBeneficiary.trim() &&
    preparedEditLines.every((line) => line.valid) &&
    editSubtotal > 0 &&
    editDiscountValid &&
    editNetTotal > 0 &&
    Number.isFinite(editPaidValue) &&
    editPaidValue >= 0 &&
    editPaidValue <= editNetTotal + 1e-9;

  function updateDraft(index: number, patch: Partial<DraftLine>) {
    setDraftLines((current) =>
      current.map((line, lineIndex) =>
        index === lineIndex ? { ...line, ...patch } : line,
      ),
    );
  }

  function selectDraftProduct(index: number, value: string) {
    const itemNumber = Number(value);
    const product = sales.products.find((item) => item.itemNumber === itemNumber);
    const catalogItem = product
      ? sales.catalog.find((item) => item.id === product.catalogId)
      : null;
    updateDraft(index, {
      itemNumber: value,
      price: catalogItem ? String(catalogItem.price) : "",
    });
  }

  async function submitProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const price = Number(productPrice);
    const quantity = Number(catalogQuantity || "0");
    if (
      !productName.trim() ||
      !Number.isFinite(price) ||
      price < 0 ||
      !Number.isFinite(quantity) ||
      quantity < 0 ||
      (quantity > 0 && !productOpeningDate)
    ) {
      setError("أدخل اسم الصنف والسعر والكمية الافتتاحية بصورة صحيحة.");
      return;
    }
    if (
      sales.catalog.some(
        (item) =>
          item.itemCategory.normalize("NFC") ===
          productName.trim().normalize("NFC"),
      )
    ) {
      setError("اسم الصنف مسجل بالفعل.");
      return;
    }
    setSaving(true);
    try {
      if (persistent) {
        const result = await saveRefrigeratorProductAction({
          itemCategory: productName,
          price,
          quantity,
          receivedDate: quantity > 0 ? productOpeningDate : undefined,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        onSalesChange((current) => ({
          ...current,
          catalog: [...current.catalog, result.catalogItem],
          products: [...current.products, result.product],
          movements: result.movement
            ? [result.movement, ...current.movements]
            : current.movements,
        }));
      } else {
        const catalogItem = {
          id: Math.max(0, ...sales.catalog.map((item) => item.id)) + 1,
          itemCategory: productName.trim().normalize("NFC"),
          price,
          quantity: 0,
        };
        const itemNumber =
          Math.max(2000, ...sales.products.map((item) => item.itemNumber)) + 1;
        onSalesChange((current) => ({
          ...current,
          catalog: [...current.catalog, catalogItem],
          products: [
            ...current.products,
            {
              id: Math.max(0, ...current.products.map((item) => item.id)) + 1,
              itemNumber,
              catalogId: catalogItem.id,
              itemCategory: catalogItem.itemCategory,
              voucherNumber: null,
              beneficiary: "",
            },
          ],
          movements:
            quantity > 0
              ? [
                  {
                    id:
                      Math.max(
                        0,
                        ...current.movements.map((item) => item.id),
                      ) + 1,
                    itemNumber,
                    itemCategory: catalogItem.itemCategory,
                    direction: "in",
                    quantity,
                    price,
                    total: quantity * price,
                    outgoing: null,
                    receivedDate: productOpeningDate,
                    outgoingDate: null,
                    issuePermitNumber: null,
                    recipient: "",
                    needsReview: false,
                    voided: false,
                    voidReason: "",
                  },
                  ...current.movements,
                ]
              : current.movements,
        }));
      }
      setProductName("");
      setProductPrice("");
      setCatalogQuantity("0");
      setProductOpeningDate(localDateValue());
    } catch {
      setError("تعذر حفظ صنف الثلاجة.");
    } finally {
      setSaving(false);
    }
  }

  async function submitReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const itemNumber = Number(receiptItemNumber);
    const quantity = Number(receiptQuantity);
    const price = Number(receiptPrice);
    if (
      !sales.products.some((item) => item.itemNumber === itemNumber) ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      !Number.isFinite(price) ||
      price < 0 ||
      !receiptDate
    ) {
      setError("راجع صنف الوارد والكمية والسعر والتاريخ.");
      return;
    }
    setSaving(true);
    try {
      if (persistent) {
        const result = await recordRefrigeratorReceiptAction({
          itemNumber,
          quantity,
          price,
          receivedDate: receiptDate,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        onSalesChange((current) => ({
          ...current,
          movements: [result.movement, ...current.movements],
        }));
      } else {
        const product = sales.products.find(
          (item) => item.itemNumber === itemNumber,
        );
        if (!product) {
          setError("لم يتم العثور على صنف الثلاجة.");
          return;
        }
        onSalesChange((current) => ({
          ...current,
          movements: [
            {
              id:
                Math.max(0, ...current.movements.map((item) => item.id)) + 1,
              itemNumber,
              itemCategory: product.itemCategory,
              direction: "in",
              quantity,
              price,
              total: quantity * price,
              outgoing: null,
              receivedDate: receiptDate,
              outgoingDate: null,
              issuePermitNumber: null,
              recipient: "",
              needsReview: false,
              voided: false,
              voidReason: "",
            },
            ...current.movements,
          ],
        }));
      }
      setReceiptQuantity("");
      setReceiptPrice("");
      setReceiptDate(localDateValue());
    } catch {
      setError("تعذر تسجيل وارد الثلاجة.");
    } finally {
      setSaving(false);
    }
  }

  async function submitSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const parsedPermit = permitNumber.trim() ? Number(permitNumber) : null;
    if (!Number.isFinite(discountValue) || discountValue < 0) {
      setError("أدخل قيمة خصم صحيحة.");
      return;
    }
    if (subtotal > 0 && discountValue > subtotal + 1e-9) {
      setError("الخصم أكبر من إجمالي الفاتورة.");
      return;
    }
    if (
      !canSaveSale ||
      !saleDate ||
      !beneficiary.trim() ||
      (parsedPermit !== null &&
        (!Number.isFinite(parsedPermit) || parsedPermit <= 0))
    ) {
      setError("أكمل بيانات الفاتورة وتأكد من صحة السعر والكمية.");
      return;
    }

    const requested = new Map<number, number>();
    for (const line of preparedLines) {
      if (!line.product) continue;
      requested.set(
        line.product.itemNumber,
        (requested.get(line.product.itemNumber) ?? 0) + line.quantity,
      );
    }
    for (const [itemNumber, quantity] of requested) {
      if (quantity > (balances.get(itemNumber) ?? 0) + 1e-9) {
        const product = sales.products.find(
          (item) => item.itemNumber === itemNumber,
        );
        setError(`الرصيد المتاح غير كافٍ للصنف ${product?.itemCategory ?? ""}.`);
        return;
      }
    }

    const saleItems = preparedLines.map((line) => ({
      itemNumber: line.product?.itemNumber ?? 0,
      price: line.price,
      quantity: line.quantity,
    }));
    setSaving(true);
    try {
      if (persistent) {
        const result = await createMeatSaleAction({
          saleDate,
          issuePermitNumber: parsedPermit,
          beneficiary: beneficiary.trim(),
          discount: discountValue,
          items: saleItems,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        onSalesChange((current) => ({
          ...current,
          invoices: [result.invoice, ...current.invoices],
          movements: [...result.movements, ...current.movements],
        }));
      } else {
        let nextMovementId = Math.max(
          0,
          ...sales.movements.map((movement) => movement.id),
        );
        const remaining = new Map(balances);
        const movementRows: RefrigeratorMovement[] = [];
        const lines: MeatSaleLine[] = [];
        for (const line of preparedLines) {
          if (!line.product) continue;
          const balance =
            (remaining.get(line.product.itemNumber) ?? 0) - line.quantity;
          remaining.set(line.product.itemNumber, balance);
          nextMovementId += 1;
          const movementId = nextMovementId;
          movementRows.push({
            id: movementId,
            itemNumber: line.product.itemNumber,
            itemCategory: line.product.itemCategory,
            direction: "out",
            quantity: null,
            price: line.price,
            total: line.total,
            outgoing: line.quantity,
            receivedDate: null,
            outgoingDate: saleDate,
            issuePermitNumber: parsedPermit,
            recipient: beneficiary.trim(),
            needsReview: false,
            voided: false,
            voidReason: "",
          });
          lines.push({
            id:
              Math.max(
                0,
                ...sales.invoices.flatMap((invoice) =>
                  invoice.lines.map((item) => item.id),
                ),
              ) +
              lines.length +
              1,
            itemCategory: line.product.itemCategory,
            price: line.price,
            quantity: line.quantity,
            total: line.total,
            refrigeratorItemNumber: line.product.itemNumber,
            movementId,
          });
        }
        const invoiceNumber =
          Math.max(0, ...sales.invoices.map((item) => item.invoiceNumber)) + 1;
        const payment: MeatSalePayment = {
          id:
            Math.max(
              0,
              ...sales.invoices.flatMap((invoice) =>
                invoice.payments.map((item) => item.id),
              ),
            ) + 1,
          kind: "payment",
          amount: netTotal,
          paymentDate: saleDate,
        };
        const invoice: MeatSaleInvoice = {
          invoiceNumber,
          saleDate,
          issuePermitNumber: parsedPermit,
          beneficiary: beneficiary.trim(),
          lines,
          subtotal,
          discount: discountValue,
          total: netTotal,
          paid: netTotal,
          voided: false,
          voidReason: "",
          payments: [payment],
        };
        onSalesChange((current) => ({
          ...current,
          invoices: [invoice, ...current.invoices],
          movements: [...movementRows, ...current.movements],
        }));
      }
      setSaleDate(localDateValue());
      setPermitNumber("");
      setBeneficiary("");
      setDiscount("0");
      setDraftLines([{ itemNumber: "", price: "", quantity: "1" }]);
      setSection("history");
    } catch {
      setError("تعذر حفظ فاتورة بيع اللحوم.");
    } finally {
      setSaving(false);
    }
  }

  async function submitVoid(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (voidTargetId === null) return;
    const invoice = sales.invoices.find(
      (entry) => entry.invoiceNumber === voidTargetId,
    );
    if (!invoice || !voidReason.trim()) {
      setError("أدخل سبب إلغاء الفاتورة.");
      return;
    }
    if (invoice.paid > 0 && !confirmRefund) {
      setError("أكد رد المبلغ قبل إلغاء الفاتورة المسددة.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      let movementIds = invoice.lines.flatMap((line) =>
        line.movementId === null ? [] : [line.movementId],
      );
      let refund: MeatSalePayment | null = null;
      if (persistent) {
        const result = await voidMeatSaleAction(
          invoice.invoiceNumber,
          voidReason,
          confirmRefund,
        );
        if (!result.ok) {
          setError(result.error);
          return;
        }
        movementIds = result.movementIds;
        refund = result.refund;
      } else if (invoice.paid > 0) {
        refund = {
          id:
            Math.max(
              0,
              ...sales.invoices.flatMap((entry) =>
                entry.payments.map((payment) => payment.id),
              ),
            ) + 1,
          kind: "refund",
          amount: invoice.paid,
          paymentDate: localDateValue(),
        };
      }
      onSalesChange((current) => ({
        ...current,
        invoices: current.invoices.map((entry) =>
          entry.invoiceNumber === voidTargetId
            ? {
                ...entry,
                payments: refund ? [...entry.payments, refund] : entry.payments,
                paid: 0,
                voided: true,
                voidReason: voidReason.trim(),
              }
            : entry,
        ),
        movements: current.movements.map((movement) =>
          movementIds.includes(movement.id)
            ? { ...movement, voided: true, voidReason: voidReason.trim() }
            : movement,
        ),
      }));
      setVoidTargetId(null);
      setVoidReason("");
      setConfirmRefund(false);
    } catch {
      setError("تعذر إلغاء فاتورة بيع اللحوم.");
    } finally {
      setSaving(false);
    }
  }

  async function submitDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (deleteTargetId === null) return;
    if (!confirmDelete) {
      setError("أكد الحذف النهائي للفاتورة أولًا.");
      return;
    }
    const invoice = sales.invoices.find(
      (entry) => entry.invoiceNumber === deleteTargetId,
    );
    if (!invoice) return;

    setError("");
    setSaving(true);
    try {
      let movementIds = invoice.lines.flatMap((line) =>
        line.movementId === null ? [] : [line.movementId],
      );
      let renumbered: SerialNumberChange[] = [];
      if (persistent) {
        const result = await deleteMeatSaleAction(deleteTargetId);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        movementIds = result.movementIds;
        renumbered = result.renumbered;
      }
      const serialMap = persistent
        ? buildSerialNumberMap(renumbered)
        : buildRemainingSerialNumberMap(
            sales.invoices
              .filter((entry) => entry.invoiceNumber !== deleteTargetId)
              .map((entry) => entry.invoiceNumber),
          );

      onSalesChange((current) => ({
        ...current,
        invoices: current.invoices
          .filter((entry) => entry.invoiceNumber !== deleteTargetId)
          .map((entry) => ({
            ...entry,
            invoiceNumber: remapSerialNumber(
              entry.invoiceNumber,
              serialMap,
            ),
          })),
        movements: current.movements.filter(
          (movement) => !movementIds.includes(movement.id),
        ),
      }));

      if (editingInvoiceNumber === deleteTargetId) {
        cancelInvoiceEdit();
      } else if (editingInvoiceNumber !== null) {
        setEditingInvoiceNumber(
          remapSerialNumber(editingInvoiceNumber, serialMap),
        );
      }
      setDeleteTargetId(null);
      setConfirmDelete(false);
      setVoidTargetId(null);
      setVoidReason("");
      setConfirmRefund(false);
    } catch {
      setError("تعذر حذف فاتورة بيع اللحوم.");
    } finally {
      setSaving(false);
    }
  }

  function startInvoiceEdit(invoice: MeatSaleInvoice) {
    if (invoice.voided) return;
    setEditingInvoiceNumber(invoice.invoiceNumber);
    setEditSaleDate(invoice.saleDate);
    setEditBeneficiary(invoice.beneficiary);
    setEditPermitNumber(
      invoice.issuePermitNumber === null
        ? ""
        : String(invoice.issuePermitNumber),
    );
    setEditDiscount(String(invoice.discount));
    setEditPaid(String(invoice.paid));
    setEditLines(
      invoice.lines.length
        ? invoice.lines.map((line) => ({
            itemNumber: String(line.refrigeratorItemNumber),
            price: String(line.price),
            quantity: String(line.quantity),
          }))
        : [{ itemNumber: "", price: "", quantity: "1" }],
    );
    setEditError("");
    setError("");
    setVoidTargetId(null);
    setDeleteTargetId(null);
    setConfirmDelete(false);
  }

  function cancelInvoiceEdit() {
    setEditingInvoiceNumber(null);
    setEditLines([]);
    setEditError("");
  }

  function updateEditLine(index: number, patch: Partial<DraftLine>) {
    setEditLines((current) =>
      current.map((line, lineIndex) =>
        lineIndex === index ? { ...line, ...patch } : line,
      ),
    );
  }

  function selectEditProduct(index: number, value: string) {
    const itemNumber = Number(value);
    const product = sales.products.find(
      (item) => item.itemNumber === itemNumber,
    );
    const catalogItem = product
      ? sales.catalog.find((item) => item.id === product.catalogId)
      : null;
    updateEditLine(index, {
      itemNumber: value,
      price: catalogItem ? String(catalogItem.price) : "",
    });
  }

  async function submitInvoiceEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editingInvoiceNumber === null) return;
    setEditError("");
    const parsedPermit = editPermitNumber.trim()
      ? Number(editPermitNumber)
      : null;
    if (
      !canSaveInvoiceEdit ||
      (parsedPermit !== null &&
        (!Number.isFinite(parsedPermit) || parsedPermit <= 0))
    ) {
      setEditError("راجع التاريخ والمستفيد والبنود والمبالغ.");
      return;
    }

    const adjustedBalances = new Map(balances);
    const currentInvoice = sales.invoices.find(
      (invoice) => invoice.invoiceNumber === editingInvoiceNumber,
    );
    for (const line of currentInvoice?.lines ?? []) {
      adjustedBalances.set(
        line.refrigeratorItemNumber,
        (adjustedBalances.get(line.refrigeratorItemNumber) ?? 0) + line.quantity,
      );
    }
    const requested = new Map<number, number>();
    for (const line of preparedEditLines) {
      if (!line.product) continue;
      requested.set(
        line.product.itemNumber,
        (requested.get(line.product.itemNumber) ?? 0) + line.quantity,
      );
    }
    for (const [itemNumber, quantity] of requested) {
      if (quantity > (adjustedBalances.get(itemNumber) ?? 0) + 1e-9) {
        const product = sales.products.find(
          (item) => item.itemNumber === itemNumber,
        );
        setEditError(
          `الرصيد المتاح غير كافٍ للصنف ${product?.itemCategory ?? ""}.`,
        );
        return;
      }
    }

    const saleItems = preparedEditLines.map((line) => ({
      itemNumber: line.product?.itemNumber ?? 0,
      price: line.price,
      quantity: line.quantity,
    }));
    setSaving(true);
    try {
      if (persistent) {
        const result = await updateMeatSaleAction({
          invoiceNumber: editingInvoiceNumber,
          saleDate: editSaleDate,
          issuePermitNumber: parsedPermit,
          beneficiary: editBeneficiary.trim(),
          discount: editDiscountValue,
          paid: editPaidValue,
          items: saleItems,
        });
        if (!result.ok) {
          setEditError(result.error);
          return;
        }
        onSalesChange((current) => ({
          ...current,
          invoices: current.invoices.map((invoice) =>
            invoice.invoiceNumber === editingInvoiceNumber
              ? result.invoice
              : invoice,
          ),
          movements: [
            ...result.movements,
            ...current.movements.filter(
              (movement) => !result.removedMovementIds.includes(movement.id),
            ),
          ],
        }));
      } else {
        const oldInvoice = sales.invoices.find(
          (invoice) => invoice.invoiceNumber === editingInvoiceNumber,
        );
        if (!oldInvoice) {
          setEditError("لم يتم العثور على الفاتورة.");
          return;
        }
        let nextMovementId = Math.max(
          0,
          ...sales.movements.map((movement) => movement.id),
        );
        let nextLineId = Math.max(
          0,
          ...sales.invoices.flatMap((invoice) =>
            invoice.lines.map((line) => line.id),
          ),
        );
        const movementRows: RefrigeratorMovement[] = [];
        const lines: MeatSaleLine[] = [];
        const remaining = new Map(adjustedBalances);
        for (const line of preparedEditLines) {
          if (!line.product) continue;
          const balance =
            (remaining.get(line.product.itemNumber) ?? 0) - line.quantity;
          remaining.set(line.product.itemNumber, balance);
          nextMovementId += 1;
          movementRows.push({
            id: nextMovementId,
            itemNumber: line.product.itemNumber,
            itemCategory: line.product.itemCategory,
            direction: "out",
            quantity: null,
            price: line.price,
            total: line.total,
            outgoing: line.quantity,
            receivedDate: null,
            outgoingDate: editSaleDate,
            issuePermitNumber: parsedPermit,
            recipient: editBeneficiary.trim(),
            needsReview: false,
            voided: false,
            voidReason: "",
          });
          nextLineId += 1;
          lines.push({
            id: nextLineId,
            itemCategory: line.product.itemCategory,
            price: line.price,
            quantity: line.quantity,
            total: line.total,
            refrigeratorItemNumber: line.product.itemNumber,
            movementId: nextMovementId,
          });
        }
        let payments = oldInvoice.payments;
        if (Math.abs(editPaidValue - oldInvoice.paid) > 1e-9) {
          const adjustment: MeatSalePayment = {
            id:
              Math.max(
                0,
                ...sales.invoices.flatMap((invoice) =>
                  invoice.payments.map((payment) => payment.id),
                ),
              ) + 1,
            kind: editPaidValue > oldInvoice.paid ? "payment" : "refund",
            amount: Math.abs(editPaidValue - oldInvoice.paid),
            paymentDate: editSaleDate,
          };
          payments = [...payments, adjustment];
        }
        const updatedInvoice: MeatSaleInvoice = {
          invoiceNumber: oldInvoice.invoiceNumber,
          saleDate: editSaleDate,
          issuePermitNumber: parsedPermit,
          beneficiary: editBeneficiary.trim(),
          lines,
          subtotal: editSubtotal,
          discount: editDiscountValue,
          total: editNetTotal,
          paid: editPaidValue,
          voided: false,
          voidReason: "",
          payments,
        };
        const oldMovementIds = oldInvoice.lines.flatMap((line) =>
          line.movementId === null ? [] : [line.movementId],
        );
        onSalesChange((current) => ({
          ...current,
          invoices: current.invoices.map((invoice) =>
            invoice.invoiceNumber === oldInvoice.invoiceNumber
              ? updatedInvoice
              : invoice,
          ),
          movements: [
            ...movementRows,
            ...current.movements.filter(
              (movement) => !oldMovementIds.includes(movement.id),
            ),
          ],
        }));
      }
      cancelInvoiceEdit();
    } catch {
      setEditError("تعذر حفظ تعديل فاتورة الثلاجة.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="content-panel inventory-panel meat-sales-panel">
      <div className="panel-heading">
        <div>
          <h3>مبيعات اللحوم ومخزون الثلاجة</h3>
          <p>
            تُسجل الفاتورة والسداد وخصم الثلاجة معًا. الأسعار مأخوذة من دليل
            الأصناف ويمكن تعديلها لكل عملية بيع.
          </p>
        </div>
        <div className="action-group">
          {canManage && <button
            className={section === "sale" ? "primary-button" : "secondary-button"}
            type="button"
            onClick={() => setSection("sale")}
          >
            فاتورة بيع
          </button>}
          {canManage && <button
            className={section === "stock" ? "primary-button" : "secondary-button"}
            type="button"
            onClick={() => setSection("stock")}
          >
            وارد الثلاجة
          </button>}
          {canManage && <button
            className={
              section === "catalog" ? "primary-button" : "secondary-button"
            }
            type="button"
            onClick={() => setSection("catalog")}
          >
            دليل الأصناف
          </button>}
          <button
            className={
              section === "history" ? "primary-button" : "secondary-button"
            }
            type="button"
            onClick={() => setSection("history")}
          >
            سجل الفواتير
          </button>
          <button
            className={
              section === "report" ? "primary-button" : "secondary-button"
            }
            type="button"
            onClick={() => setSection("report")}
          >
            تقرير الثلاجة
          </button>
          <button
            className={
              section === "balances" ? "primary-button" : "secondary-button"
            }
            type="button"
            onClick={() => setSection("balances")}
          >
            الأرصدة
          </button>
        </div>
      </div>

      {error && (
        <p className="form-error sales-error" role="alert">
          {error}
        </p>
      )}
      {canManage && section === "catalog" && (
        <>
          <form className="inventory-form sales-form" onSubmit={submitProduct}>
            <label className="form-field">
              اسم الصنف
              <input
                required
                maxLength={160}
                value={productName}
                onChange={(event) => setProductName(event.target.value)}
              />
            </label>
            <label className="form-field">
              السعر المحفوظ
              <input
                type="number"
                min="0"
                step="any"
                required
                value={productPrice}
                onChange={(event) => setProductPrice(event.target.value)}
              />
            </label>
            <label className="form-field">
              الكمية الافتتاحية (اختياري)
              <input
                type="number"
                min="0"
                step="any"
                value={catalogQuantity}
                onChange={(event) => setCatalogQuantity(event.target.value)}
              />
            </label>
            <label className="form-field">
              تاريخ الرصيد الافتتاحي
              <input
                type="date"
                required={Number(catalogQuantity) > 0}
                value={productOpeningDate}
                onChange={(event) => setProductOpeningDate(event.target.value)}
              />
            </label>
            <p className="access-note sales-wide">
              رصيد الثلاجة الفعلي يُحسب من إيصالات الوارد وحركات البيع. أي كمية
              افتتاحية تُسجَّل كحركة وارد وتظهر مباشرة في الأرصدة.
            </p>
            <button className="primary-button" disabled={saving}>
              إضافة الصنف إلى الثلاجة
            </button>
          </form>
          <div className="table-wrap">
            <table className="resident-table inventory-table">
              <thead>
                <tr>
                  <th scope="col">ID</th>
                  <th scope="col">اسم الصنف</th>
                  <th scope="col">السعر</th>
                  <th scope="col">رقم الصنف بالثلاجة</th>
                  <th scope="col">الرصيد الحالي</th>
                  <th scope="col">قيمة الرصيد</th>
                  {canManage && <th className="no-print" scope="col">إجراءات</th>}
                </tr>
              </thead>
              <tbody>
                {sales.catalog.map((item) => {
                  const product = sales.products.find(
                    (entry) => entry.catalogId === item.id,
                  );
                  const balance = product
                    ? (balances.get(product.itemNumber) ?? 0)
                    : 0;
                  const balanceRow = product
                    ? balanceRows.find((row) => row.product.itemNumber === product.itemNumber)
                    : undefined;
                  const isEditing = editingProductNumber === product?.itemNumber;
                  return (
                    <tr key={item.id}>
                      <td>{item.id}</td>
                      <td>{isEditing ? <input aria-label="اسم الصنف" value={editProductName} onChange={(event) => setEditProductName(event.target.value)} /> : item.itemCategory}</td>
                      <td>{isEditing ? <input aria-label="السعر" type="number" min="0" step="any" value={editProductPrice} onChange={(event) => setEditProductPrice(event.target.value)} /> : numberFormatter.format(item.price)}</td>
                      <td>{product?.itemNumber ?? "—"}</td>
                      <td>{isEditing ? <input aria-label="الرصيد الحالي" type="number" min="0" step="any" value={editProductQuantity} onChange={(event) => setEditProductQuantity(event.target.value)} /> : numberFormatter.format(balance)}</td>
                      <td>{numberFormatter.format(balance * (isEditing ? (Number(editProductPrice) || 0) : item.price))} ج.م</td>
                      {canManage && <td className="no-print">
                        {isEditing && balanceRow ? <div className="resident-report-actions">
                          <button className="primary-button" type="button" disabled={saving} onClick={() => void saveProductEdit(balanceRow)}>حفظ</button>
                          <button className="secondary-button" type="button" onClick={() => { setEditingProductNumber(null); setEditProductError(""); }}>إلغاء</button>
                          {editProductError && <span role="alert">{editProductError}</span>}
                        </div> : <div className="action-group">
                          <button className="secondary-button" type="button" disabled={!product} onClick={() => {
                            if (!product) return;
                            setEditingProductNumber(product.itemNumber);
                            setEditProductName(item.itemCategory);
                            setEditProductPrice(String(item.price));
                            setEditProductQuantity(String(balance));
                            setEditProductError("");
                          }}>تعديل</button>
                          <button className="table-action danger-action" type="button" disabled={saving} onClick={() => void removeProduct({
                            catalogId: item.id,
                            itemNumber: product?.itemNumber ?? null,
                            name: item.itemCategory,
                          })}>حذف</button>
                        </div>}
                      </td>}
                    </tr>
                  );
                })}
                {!sales.catalog.length && (
                  <tr>
                    <td colSpan={canManage ? 7 : 6}>
                      <div className="empty-state">لا توجد أصناف مسجلة.</div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {canManage && section === "stock" && (
        <>
          <form className="inventory-form sales-form" onSubmit={submitReceipt}>
            <label className="form-field">
              الصنف
              <SearchableSelect
                required
                value={receiptItemNumber}
                onChange={(event) => {
                  const value = event.target.value;
                  setReceiptItemNumber(value);
                  const product = sales.products.find(
                    (item) => String(item.itemNumber) === value,
                  );
                  const catalogItem = product
                    ? sales.catalog.find((item) => item.id === product.catalogId)
                    : null;
                  setReceiptPrice(catalogItem ? String(catalogItem.price) : "");
                }}
              >
                <option value="">اختر الصنف</option>
                {sales.products.map((product) => (
                  <option key={product.itemNumber} value={product.itemNumber}>
                    {product.itemCategory} — {product.itemNumber}
                  </option>
                ))}
              </SearchableSelect>
            </label>
            <label className="form-field">
              كمية الوارد
              <input
                type="number"
                min="0.01"
                step="any"
                required
                value={receiptQuantity}
                onChange={(event) => setReceiptQuantity(event.target.value)}
              />
            </label>
            <label className="form-field">
              سعر الوحدة
              <input
                type="number"
                min="0"
                step="any"
                required
                value={receiptPrice}
                onChange={(event) => setReceiptPrice(event.target.value)}
              />
            </label>
            <label className="form-field">
              تاريخ الوارد
              <input
                type="date"
                required
                value={receiptDate}
                onChange={(event) => setReceiptDate(event.target.value)}
              />
            </label>
            <button className="primary-button" disabled={saving}>
              تسجيل الوارد
            </button>
          </form>
          <div className="inventory-summary">
            {sales.products.map((product) => (
              <div className="inventory-summary-card" key={product.itemNumber}>
                <span>
                  {product.itemCategory} — {product.itemNumber}
                </span>
                <strong>
                  {numberFormatter.format(balances.get(product.itemNumber) ?? 0)}
                </strong>
                <span>الرصيد المتاح</span>
              </div>
            ))}
            {!sales.products.length && (
              <p className="access-note">أضف صنفًا إلى دليل الثلاجة أولًا.</p>
            )}
          </div>
          <div className="panel-heading inventory-history-heading">
            <div>
              <h3>حركات الثلاجة</h3>
              <p>الوارد والبيع والإلغاءات محفوظة كسجل.</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="resident-table inventory-table">
              <thead>
                <tr>
                  <th scope="col">التاريخ</th>
                  <th scope="col">رقم الصنف</th>
                  <th scope="col">اسم الصنف</th>
                  <th scope="col">الوارد</th>
                  <th scope="col">المنصرف</th>
                  <th scope="col">الرصيد الحالي</th>
                  <th scope="col">المستفيد / الحالة</th>
                </tr>
              </thead>
              <tbody data-print-chronological="true">
                {visibleFridgeMovements.map((movement) => (
                  <tr key={movement.id}>
                    <td>
                      {formatDate(
                        movement.receivedDate ?? movement.outgoingDate ?? "",
                      )}
                    </td>
                    <td>{movement.itemNumber}</td>
                    <td>{fridgeItemName(movement)}</td>
                    <td>
                      {movement.quantity === null
                        ? "—"
                        : numberFormatter.format(movement.quantity)}
                    </td>
                    <td>
                      {movement.outgoing === null
                        ? "—"
                        : numberFormatter.format(movement.outgoing)}
                    </td>
                    <td>
                      {numberFormatter.format(
                        balances.get(movement.itemNumber) ?? 0,
                      )}
                    </td>
                    <td>
                      {movement.needsReview
                        ? "قيد المراجعة"
                        : movement.voided
                        ? `ملغاة: ${movement.voidReason}`
                        : movement.recipient || "سارية"}
                    </td>
                  </tr>
                ))}
                {!sales.movements.length && (
                  <tr>
                    <td colSpan={7}>
                      <div className="empty-state">لا توجد حركات مسجلة.</div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {canManage && section === "sale" && (
        <form className="inventory-form sales-form" onSubmit={submitSale}>
          <label className="form-field">
            تاريخ البيع
            <input
              type="date"
              required
              value={saleDate}
              onChange={(event) => setSaleDate(event.target.value)}
            />
          </label>
          <label className="form-field">
            رقم اذن الصرف
            <input
              type="number"
              min="0.01"
              step="any"
              value={permitNumber}
              onChange={(event) => setPermitNumber(event.target.value)}
            />
          </label>
          <label className="form-field">
            اسم المستفيد
            <input
              required
              maxLength={160}
              value={beneficiary}
              onChange={(event) => setBeneficiary(event.target.value)}
            />
          </label>
          <label className="form-field">
            خصم الفاتورة
            <input
              type="number"
              min="0"
              step="any"
              value={discount}
              onChange={(event) => setDiscount(event.target.value)}
            />
          </label>

          <div className="sales-lines">
            {preparedLines.map((line, index) => (
              <div className="sales-line" key={index}>
                <label className="form-field">
                  اسم الصنف
                  <SearchableSelect
                    required
                    value={line.draft.itemNumber}
                    onChange={(event) =>
                      selectDraftProduct(index, event.target.value)
                    }
                  >
                    <option value="">اختر الصنف</option>
                    {sales.products.map((product) => {
                      const catalogItem = sales.catalog.find(
                        (item) => item.id === product.catalogId,
                      );
                      return (
                        <option
                          key={product.itemNumber}
                          value={product.itemNumber}
                        >
                          {product.itemCategory} — السعر{" "}
                          {numberFormatter.format(catalogItem?.price ?? 0)} —
                          الرصيد{" "}
                          {numberFormatter.format(
                            balances.get(product.itemNumber) ?? 0,
                          )}
                        </option>
                      );
                    })}
                  </SearchableSelect>
                </label>
                <label className="form-field">
                  السعر (قابل للتعديل)
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={line.draft.price}
                    onChange={(event) =>
                      updateDraft(index, { price: event.target.value })
                    }
                  />
                </label>
                <label className="form-field">
                  الكمية
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    required
                    value={line.draft.quantity}
                    onChange={(event) =>
                      updateDraft(index, { quantity: event.target.value })
                    }
                  />
                </label>
                <span className="sales-line-total">
                  الإجمالي:{" "}
                  {line.valid ? numberFormatter.format(line.total) : "تحقق من البند"}
                </span>
                {draftLines.length > 1 && (
                  <button
                    className="table-action"
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      setDraftLines((current) =>
                        current.filter((_, lineIndex) => index !== lineIndex),
                      )
                    }
                  >
                    حذف البند
                  </button>
                )}
              </div>
            ))}
          </div>
          <button
            className="secondary-button"
            type="button"
            disabled={saving || draftLines.length >= 100}
            onClick={() =>
              setDraftLines((current) => [
                ...current,
                { itemNumber: "", price: "", quantity: "1" },
              ])
            }
          >
            إضافة بند
          </button>
          <div className="sales-total">
            الإجمالي قبل الخصم:{" "}
            <strong>{numberFormatter.format(subtotal)}</strong> — الخصم:{" "}
            <strong>{numberFormatter.format(discountValid ? discountValue : 0)}</strong>{" "}
            — الإجمالي المستحق والمدفوع عند الحفظ:{" "}
            <strong>{numberFormatter.format(netTotal)}</strong> ج.م
          </div>
          {!discountValid && (
            <p className="form-error" role="alert">
              الخصم يجب ألا يتجاوز إجمالي الفاتورة.
            </p>
          )}
          {!sales.products.length && (
            <p className="access-note">أضف صنفًا للثلاجة ثم سجل واردًا أولًا.</p>
          )}
          <div className="action-group">
            <button
              className="primary-button"
              disabled={saving || !canSaveSale}
            >
              {saving ? "جارٍ الحفظ..." : "حفظ الفاتورة وخصم الثلاجة"}
            </button>
          </div>
        </form>
      )}

      {section === "history" && (
        <div className="sales-invoice-list" data-print-chronological="true">
          {historyInvoices.map((invoice) => {
            const remaining = meatSaleRemaining(invoice);
            return (
            <article className="sales-invoice-card" key={invoice.invoiceNumber}>
              <PrintBrand
                title={`فاتورة الثلاجة رقم ${invoice.invoiceNumber}`}
                subtitle={invoice.beneficiary}
                meta={[
                  { label: "التاريخ", value: formatDate(invoice.saleDate) },
                  ...(invoice.discount > 0
                    ? [
                        {
                          label: "الإجمالي قبل الخصم",
                          value: formatOptionalNumber(invoice.subtotal),
                        },
                        {
                          label: "الخصم",
                          value: numberFormatter.format(invoice.discount),
                        },
                      ]
                    : []),
                  { label: "الإجمالي المستحق", value: formatOptionalNumber(invoice.total) },
                  { label: "المسدد", value: numberFormatter.format(invoice.paid) },
                  {
                    label: "المتبقي",
                    value: remaining === null ? "—" : numberFormatter.format(remaining),
                  },
                  { label: "الحالة", value: invoice.voided ? "ملغاة" : meatSaleStatus(invoice) },
                ]}
              />
              <div className="sales-invoice-heading">
                <div>
                  <h4>فاتورة الثلاجة رقم {invoice.invoiceNumber}</h4>
                  <p>
                    {formatDate(invoice.saleDate)} — {invoice.beneficiary}
                    {invoice.issuePermitNumber === null
                      ? ""
                      : ` — إذن الصرف ${numberFormatter.format(invoice.issuePermitNumber)}`}
                  </p>
                </div>
                <div className="sales-invoice-totals">
                  {invoice.discount > 0 && (
                    <>
                      <span>
                        الإجمالي قبل الخصم:{" "}
                        {formatOptionalNumber(invoice.subtotal)} ج.م
                      </span>
                      <span>
                        الخصم: {numberFormatter.format(invoice.discount)} ج.م
                      </span>
                    </>
                  )}
                  <span>
                    الإجمالي المستحق: {formatOptionalNumber(invoice.total)} ج.م
                  </span>
                  <span>المسدد: {numberFormatter.format(invoice.paid)} ج.م</span>
                  <span>
                    المتبقي: {remaining === null ? "—" : `${numberFormatter.format(remaining)} ج.م`}
                  </span>
                  <strong>{meatSaleStatus(invoice)}</strong>
                  {invoice.voided && <span>{invoice.voidReason}</span>}
                  {canManage && !invoice.voided && (
                    <button
                      className="secondary-button no-print"
                      type="button"
                      onClick={() => startInvoiceEdit(invoice)}
                    >
                      تعديل الفاتورة
                    </button>
                  )}
                  <button
                    className="secondary-button thermal-print-button no-print"
                    type="button"
                    title="طباعة حرارية بعرض 80 مم — Rongta RP350"
                    onClick={(event) => {
                      const card = event.currentTarget.closest(".sales-invoice-card");
                      if (card instanceof HTMLElement) {
                        printThermalReceipt(card, {
                          title: `إيصال فاتورة الثلاجة رقم ${invoice.invoiceNumber}`,
                        });
                      }
                    }}
                  >
                    طباعة حرارية
                  </button>
                  <button
                    className="secondary-button no-print"
                    type="button"
                    onClick={(event) => {
                      const card = event.currentTarget.closest(".sales-invoice-card");
                      if (card instanceof HTMLElement) printSingleRecord(card);
                    }}
                  >
                    طباعة عادية
                  </button>
                </div>
              </div>
              {canManage && editingInvoiceNumber === invoice.invoiceNumber && (
                <form
                  className="inventory-form sales-form no-print"
                  onSubmit={submitInvoiceEdit}
                >
                  <h4>تعديل فاتورة الثلاجة رقم {invoice.invoiceNumber}</h4>
                  <label className="form-field">
                    تاريخ البيع
                    <input
                      type="date"
                      required
                      value={editSaleDate}
                      onChange={(event) => setEditSaleDate(event.target.value)}
                    />
                  </label>
                  <label className="form-field">
                    المستفيد
                    <input
                      required
                      maxLength={160}
                      value={editBeneficiary}
                      onChange={(event) => setEditBeneficiary(event.target.value)}
                    />
                  </label>
                  <label className="form-field">
                    إذن الصرف (اختياري)
                    <input
                      type="number"
                      min="1"
                      step="any"
                      value={editPermitNumber}
                      onChange={(event) => setEditPermitNumber(event.target.value)}
                    />
                  </label>
                  <label className="form-field">
                    الخصم
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={editDiscount}
                      onChange={(event) => setEditDiscount(event.target.value)}
                    />
                  </label>
                  <div className="sales-lines">
                    {editLines.map((line, index) => {
                      const prepared = preparedEditLines[index];
                      return (
                        <div className="sales-line" key={index}>
                          <label className="form-field">
                            الصنف
                            <SearchableSelect
                              required
                              value={line.itemNumber}
                              onChange={(event) =>
                                selectEditProduct(index, event.target.value)
                              }
                            >
                              <option value="">اختر الصنف</option>
                              {sales.products.map((product) => (
                                <option
                                  key={product.itemNumber}
                                  value={product.itemNumber}
                                >
                                  {product.itemCategory} — {product.itemNumber}
                                </option>
                              ))}
                            </SearchableSelect>
                          </label>
                          <label className="form-field">
                            السعر
                            <input
                              type="number"
                              min="0"
                              step="any"
                              required
                              value={line.price}
                              onChange={(event) =>
                                updateEditLine(index, {
                                  price: event.target.value,
                                })
                              }
                            />
                          </label>
                          <label className="form-field">
                            الكمية
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              required
                              value={line.quantity}
                              onChange={(event) =>
                                updateEditLine(index, {
                                  quantity: event.target.value,
                                })
                              }
                            />
                          </label>
                          <span className="sales-line-total">
                            الإجمالي:{" "}
                            {prepared?.valid
                              ? numberFormatter.format(prepared.total)
                              : "تحقق من السعر والكمية"}
                          </span>
                          {editLines.length > 1 && (
                            <button
                              className="table-action"
                              type="button"
                              disabled={saving}
                              onClick={() =>
                                setEditLines((current) =>
                                  current.filter(
                                    (_, lineIndex) => lineIndex !== index,
                                  ),
                                )
                              }
                            >
                              حذف البند
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={saving || editLines.length >= 100}
                    onClick={() =>
                      setEditLines((current) => [
                        ...current,
                        { itemNumber: "", price: "", quantity: "1" },
                      ])
                    }
                  >
                    إضافة بند
                  </button>
                  <label className="form-field">
                    المسدد
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={editPaid}
                      onChange={(event) => setEditPaid(event.target.value)}
                    />
                  </label>
                  <div className="sales-total sales-wide">
                    الإجمالي قبل الخصم: {numberFormatter.format(editSubtotal)} —
                    الصافي: {numberFormatter.format(editNetTotal)} — المتبقي:{" "}
                    {numberFormatter.format(
                      Math.max(0, editNetTotal - editPaidValue),
                    )}
                  </div>
                  {editError && (
                    <p className="form-error" role="alert">
                      {editError}
                    </p>
                  )}
                  <div className="action-group">
                    <button
                      className="secondary-button"
                      type="button"
                      disabled={saving}
                      onClick={cancelInvoiceEdit}
                    >
                      تراجع
                    </button>
                    <button
                      className="primary-button"
                      disabled={saving || !canSaveInvoiceEdit}
                    >
                      {saving ? "جارٍ الحفظ..." : "حفظ تعديل الفاتورة"}
                    </button>
                  </div>
                </form>
              )}
              <div className="table-wrap">
                <table className="resident-table inventory-table">
                  <thead>
                    <tr>
                      <th scope="col">اسم الصنف</th>
                      <th scope="col">السعر</th>
                      <th scope="col">الكمية</th>
                      <th scope="col">الاجمالى</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.lines.map((line) => (
                      <tr key={line.id}>
                        <td>{line.itemCategory}</td>
                        <td>{numberFormatter.format(line.price)}</td>
                        <td>{numberFormatter.format(line.quantity)}</td>
                        <td>{formatOptionalNumber(line.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    {invoice.discount > 0 && (
                      <>
                        <tr>
                          <th colSpan={3}>الإجمالي قبل الخصم</th>
                          <td>
                            {invoice.subtotal === null
                              ? "—"
                              : `${formatOptionalNumber(invoice.subtotal)} ج.م`}
                          </td>
                        </tr>
                        <tr>
                          <th colSpan={3}>الخصم</th>
                          <td>
                            {numberFormatter.format(invoice.discount)} ج.م
                          </td>
                        </tr>
                      </>
                    )}
                    <tr>
                      <th colSpan={3}>الإجمالي المستحق</th>
                      <td>
                        {invoice.total === null
                          ? "—"
                          : `${formatOptionalNumber(invoice.total)} ج.م`}
                      </td>
                    </tr>
                    <tr>
                      <th colSpan={3}>المسدد</th>
                      <td>{numberFormatter.format(invoice.paid)} ج.م</td>
                    </tr>
                    <tr>
                      <th colSpan={3}>المتبقي</th>
                      <td>
                        {remaining === null
                          ? "—"
                          : `${numberFormatter.format(remaining)} ج.م`}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              {invoice.payments.length > 0 && (
                <p className="access-note">
                  سجل السداد:{" "}
                  {invoice.payments
                    .map(
                      (payment) =>
                        `${payment.kind === "refund" ? "رد" : "سداد"} ${numberFormatter.format(payment.amount)} (${formatDate(payment.paymentDate)})`,
                    )
                    .join(" — ")}
                </p>
              )}
              {canManage && deleteTargetId !== invoice.invoiceNumber && (
                <button
                  className="table-action table-action-danger"
                  type="button"
                  onClick={() => {
                    setDeleteTargetId(invoice.invoiceNumber);
                    setConfirmDelete(false);
                    setVoidTargetId(null);
                    setVoidReason("");
                    setConfirmRefund(false);
                    cancelInvoiceEdit();
                    setError("");
                  }}
                >
                  حذف نهائي
                </button>
              )}
              {canManage && !invoice.voided && voidTargetId !== invoice.invoiceNumber && deleteTargetId !== invoice.invoiceNumber && (
                <button
                  className="table-action"
                  type="button"
                  onClick={() => {
                    setVoidTargetId(invoice.invoiceNumber);
                    setVoidReason("");
                    setConfirmRefund(false);
                    setDeleteTargetId(null);
                    setConfirmDelete(false);
                    setError("");
                  }}
                >
                  إلغاء الفاتورة
                </button>
              )}
              {canManage && voidTargetId === invoice.invoiceNumber && (
                <form className="sales-inline-form no-print" onSubmit={submitVoid}>
                  <label className="form-field">
                    سبب الإلغاء
                    <input
                      required
                      maxLength={500}
                      value={voidReason}
                      onChange={(event) => setVoidReason(event.target.value)}
                    />
                  </label>
                  {invoice.paid > 0 && (
                    <label className="toggle-label">
                      <input
                        type="checkbox"
                        checked={confirmRefund}
                        onChange={(event) =>
                          setConfirmRefund(event.target.checked)
                        }
                      />
                      أؤكد رد كامل المبلغ المسدد
                    </label>
                  )}
                  <button className="primary-button" disabled={saving}>
                    تأكيد الإلغاء ورد المخزون
                  </button>
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={saving}
                    onClick={() => setVoidTargetId(null)}
                  >
                    تراجع
                  </button>
                </form>
              )}
              {canManage && deleteTargetId === invoice.invoiceNumber && (
                <form
                  className="sales-inline-form sales-delete-form no-print"
                  onSubmit={submitDelete}
                >
                  <p className="sales-delete-warning">
                    سيتم حذف الفاتورة رقم {invoice.invoiceNumber} نهائيًا مع
                    بنودها ومدفوعاتها وحركات الخصم المرتبطة بها، وستعود
                    الكميات المخصومة إلى أرصدة الثلاجة. لا يمكن التراجع عن
                    الحذف.
                  </p>
                  <label className="toggle-label">
                    <input
                      type="checkbox"
                      checked={confirmDelete}
                      onChange={(event) =>
                        setConfirmDelete(event.target.checked)
                      }
                    />
                    أؤكد الحذف النهائي للفاتورة وإرجاع الكميات إلى الثلاجة
                  </label>
                  <button
                    className="danger-button"
                    disabled={saving || !confirmDelete}
                  >
                    {saving ? "جارٍ الحذف..." : "تأكيد الحذف النهائي"}
                  </button>
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      setDeleteTargetId(null);
                      setConfirmDelete(false);
                    }}
                  >
                    تراجع
                  </button>
                </form>
              )}
            </article>
            );
          })}
          {!sales.invoices.length && (
            <div className="empty-state">لا توجد فواتير بيع مسجلة بعد.</div>
          )}
        </div>
      )}

      {section === "report" && (
        <div>
          <PrintBrand
            title="تقرير الثلاجة"
            subtitle="الوارد والمنصرف والرصيد المتبقي وحركة الفواتير خلال الفترة المحددة"
            meta={[
              {
                label: "الفترة",
                value:
                  !appliedReportStartDate && !appliedReportEndDate
                    ? "كل الفترة"
                    : `${appliedReportStartDate ? formatDate(appliedReportStartDate) : "بدون بداية"} — ${appliedReportEndDate ? formatDate(appliedReportEndDate) : "بدون نهاية"}`,
              },
              {
                label: "الصنف",
                value:
                  appliedReportItemNumber === "all"
                    ? "كل الأصناف"
                    : sales.products.find(
                        (product) =>
                          String(product.itemNumber) ===
                          appliedReportItemNumber,
                      )?.itemCategory ?? appliedReportItemNumber,
              },
              {
                label: "إجمالي الفواتير",
                value: formatOptionalNumber(reportSummary.invoiceTotal),
              },
              {
                label: "المتبقي",
                value: formatOptionalNumber(reportSummary.invoiceOutstanding),
              },
            ]}
          />
          <div className="panel-heading">
            <div>
              <h3>تقرير الثلاجة والأرصدة</h3>
              <p>
                يعرض إجمالي الوارد والمنصرف وقيمة الرصيد المتبقي، مع تفصيل كل
                حركة وتاريخها وفواتير البيع خلال الفترة.
              </p>
            </div>
            <div className="resident-report-actions">
              <button
                className="secondary-button"
                type="button"
                onClick={() => printCurrentView({ section: "both" })}
              >
                طباعة الكل
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={() => printCurrentView({ section: "summary" })}
              >
                طباعة الملخص فقط
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={() => printCurrentView({ section: "detail" })}
              >
                طباعة الحركات فقط
              </button>
            </div>
          </div>

          <form className="resident-report-filters" onSubmit={applyReportDates}>
            <label>
              الصنف
              <SearchableSelect value={reportItemNumber} onChange={(event) => setReportItemNumber(event.target.value)}>
                <option value="all">كل الأصناف</option>
                {sales.products.map((product) => <option key={product.itemNumber} value={product.itemNumber}>{product.itemCategory}</option>)}
              </SearchableSelect>
            </label>
            <label>
              من تاريخ
              <input
                type="date"
                value={reportStartDate}
                onChange={(event) => setReportStartDate(event.target.value)}
              />
            </label>
            <label>
              إلى تاريخ
              <input
                type="date"
                value={reportEndDate}
                onChange={(event) => setReportEndDate(event.target.value)}
              />
            </label>
            <button className="primary-button" type="submit">
              عرض التقرير
            </button>
            <button
              className="secondary-button"
              type="button"
              onClick={() => {
                setReportStartDate("");
                setReportEndDate("");
                setAppliedReportStartDate("");
                setAppliedReportEndDate("");
                setAppliedReportItemNumber(reportItemNumber);
                setReportError("");
              }}
            >
              كل الفترة
            </button>
            <button
              className="secondary-button"
              type="button"
              onClick={() => {
                setReportStartDate(firstRecordedDate(sales));
                setReportEndDate(localDateValue());
                setAppliedReportStartDate(firstRecordedDate(sales));
                setAppliedReportEndDate(localDateValue());
                setReportItemNumber("all");
                setAppliedReportItemNumber("all");
                setReportError("");
              }}
            >
              إعادة ضبط
            </button>
          </form>
          <p className="access-note sales-wide">
            اختر الصنف وحده ثم «كل الفترة» لعرض كل حركاته بلا حد زمني، أو حدد
            الفترة وحدها لعرض كل الأصناف خلالها.
          </p>

          {reportError && (
            <p className="resident-report-error" role="alert">
              {reportError}
            </p>
          )}

          <div className="resident-report-summary report-summary">
            <article>
              <span>الوارد (كمية)</span>
              <strong>
                {numberFormatter.format(reportSummary.incomingQuantity)}
              </strong>
            </article>
            <article>
              <span>الوارد (قيمة)</span>
              <strong>{formatOptionalNumber(reportSummary.incomingValue)}</strong>
            </article>
            <article>
              <span>المنصرف (كمية)</span>
              <strong>
                {numberFormatter.format(reportSummary.outgoingQuantity)}
              </strong>
            </article>
            <article>
              <span>المنصرف (قيمة)</span>
              <strong>{formatOptionalNumber(reportSummary.outgoingValue)}</strong>
            </article>
            <article>
              <span>الرصيد المتبقي (كمية)</span>
              <strong>
                {numberFormatter.format(reportSummary.remainingQuantity)}
              </strong>
            </article>
            <article>
              <span>الرصيد المتبقي (قيمة)</span>
              <strong>
                {formatOptionalNumber(reportSummary.remainingValue)}
              </strong>
            </article>
            <article>
              <span>عدد الفواتير</span>
              <strong>{numberFormatter.format(reportSummary.invoiceCount)}</strong>
            </article>
            <article>
              <span>إجمالي الفواتير</span>
              <strong>{formatOptionalNumber(reportSummary.invoiceTotal)}</strong>
            </article>
            <article>
              <span>إجمالي الخصومات</span>
              <strong>{numberFormatter.format(reportSummary.invoiceDiscount)}</strong>
            </article>
            <article>
              <span>المسدد</span>
              <strong>{numberFormatter.format(reportSummary.invoicePaid)}</strong>
            </article>
            <article>
              <span>المتبقي على النزلاء</span>
              <strong>
                {formatOptionalNumber(reportSummary.invoiceOutstanding)}
              </strong>
            </article>
          </div>

          <div className="table-wrap resident-report-details report-detail">
            <table className="resident-table">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>رقم الصنف</th>
                  <th>اسم الصنف</th>
                  <th>الوارد</th>
                  <th>المنصرف</th>
                  <th>السعر</th>
                  <th>قيمة الوارد</th>
                  <th>قيمة المنصرف</th>
                  <th>الرصيد الحالي</th>
                  <th>المستفيد / الحالة</th>
                </tr>
              </thead>
              <tbody data-print-chronological="true">
                {reportMovements.map((movement) => (
                  <tr key={movement.id}>
                    <td>
                      {formatDate(
                        movement.receivedDate ?? movement.outgoingDate ?? "",
                      )}
                    </td>
                    <td>{movement.itemNumber}</td>
                    <td>{fridgeItemName(movement)}</td>
                    <td>
                      {movement.quantity === null
                        ? "—"
                        : numberFormatter.format(movement.quantity)}
                    </td>
                    <td>
                      {movement.outgoing === null
                        ? "—"
                        : numberFormatter.format(movement.outgoing)}
                    </td>
                    <td>{formatOptionalNumber(movement.price)}</td>
                    <td>
                      {movement.quantity === null || movement.price === null
                        ? "—"
                        : numberFormatter.format(
                            movement.quantity * movement.price,
                          )}
                    </td>
                    <td>
                      {movement.outgoing === null || movement.price === null
                        ? "—"
                        : numberFormatter.format(
                            movement.outgoing * movement.price,
                          )}
                    </td>
                    <td>
                      {numberFormatter.format(
                        reportBalances.get(movement.itemNumber) ?? 0,
                      )}
                    </td>
                    <td>
                      {movement.needsReview
                        ? "قيد المراجعة"
                        : movement.voided
                        ? `ملغاة: ${movement.voidReason}`
                        : movement.recipient || "سارية"}
                    </td>
                  </tr>
                ))}
                {!reportMovements.length && (
                  <tr>
                    <td colSpan={10}>
                      <div className="empty-state">
                        لا توجد حركات ثلاجة خلال الفترة المحددة.
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="table-wrap resident-report-details report-detail">
            <table className="resident-table">
              <thead>
                <tr>
                  <th>رقم الفاتورة</th>
                  <th>التاريخ</th>
                  <th>المستفيد</th>
                  <th>الخصم</th>
                  <th>الإجمالي المستحق</th>
                  <th>المسدد</th>
                  <th>المتبقي</th>
                  <th>الحالة</th>
                  <th>الإجراءات</th>
                </tr>
              </thead>
              <tbody data-print-chronological="true">
                {reportInvoices.map((invoice) => {
                  const remaining = meatSaleRemaining(invoice);
                  return (
                  <tr key={invoice.invoiceNumber}>
                    <td>{invoice.invoiceNumber}</td>
                    <td>{formatDate(invoice.saleDate)}</td>
                    <td>{invoice.beneficiary}</td>
                    <td>{formatOptionalNumber(invoice.discount)}</td>
                    <td>{formatOptionalNumber(invoice.total)}</td>
                    <td>{numberFormatter.format(invoice.paid)}</td>
                    <td>
                      {remaining === null ? "—" : numberFormatter.format(remaining)}
                    </td>
                    <td>{meatSaleStatus(invoice)}</td>
                    <td>
                      <PrintBrand
                        title={`فاتورة الثلاجة رقم ${invoice.invoiceNumber}`}
                        subtitle={invoice.beneficiary}
                        meta={[
                          { label: "التاريخ", value: formatDate(invoice.saleDate) },
                          { label: "الإجمالي قبل الخصم", value: formatOptionalNumber(invoice.subtotal) },
                          { label: "الخصم", value: formatOptionalNumber(invoice.discount) },
                          { label: "الإجمالي المستحق", value: formatOptionalNumber(invoice.total) },
                          { label: "المسدد", value: numberFormatter.format(invoice.paid) },
                          { label: "المتبقي", value: remaining === null ? "—" : numberFormatter.format(remaining) },
                          { label: "الحالة", value: meatSaleStatus(invoice) },
                        ]}
                      />
                      <button
                        className="table-action no-print"
                        type="button"
                        onClick={(event) => {
                          const row = event.currentTarget.closest("tr");
                          if (row instanceof HTMLElement) printSingleRecord(row);
                        }}
                      >
                        طباعة عادية
                      </button>
                      {canManage && !invoice.voided && (
                        <button
                          className="table-action no-print"
                          type="button"
                          onClick={() => {
                            setSection("history");
                            startInvoiceEdit(invoice);
                          }}
                        >
                          تعديل
                        </button>
                      )}
                      {canManage && (
                        <button
                          className="table-action table-action-danger no-print"
                          type="button"
                          onClick={() => {
                            setSection("history");
                            setDeleteTargetId(invoice.invoiceNumber);
                            setConfirmDelete(false);
                            setVoidTargetId(null);
                            setVoidReason("");
                            setConfirmRefund(false);
                            cancelInvoiceEdit();
                            setError("");
                          }}
                        >
                          حذف نهائي
                        </button>
                      )}
                    </td>
                  </tr>
                  );
                })}
                {!reportInvoices.length && (
                  <tr>
                    <td colSpan={canManage ? 10 : 9}>
                      <div className="empty-state">
                        لا توجد فواتير بيع خلال الفترة المحددة.
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {section === "balances" && (
        <div>
          <PrintBrand
            title="أرصدة الثلاجة"
            subtitle="الرصيد الحالي لكل صنف وقيمة الوارد والمنصرف والمتبقي"
          />
          <div className="panel-heading">
            <div>
              <h3>أرصدة الثلاجة والمنصرف والمتبقي</h3>
              <p>
                رصيد كل صنف محسوب من إيصالات الوارد وحركات البيع، مع قيمة
                الوارد والمنصرف والرصيد المتبقي.
              </p>
            </div>
            <div className="resident-report-actions">
              <button
                className="secondary-button"
                type="button"
                onClick={() => printCurrentView({ section: "both" })}
              >
                طباعة الكل
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={() => printCurrentView({ section: "summary" })}
              >
                طباعة الملخص فقط
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={() => printCurrentView({ section: "detail" })}
              >
                طباعة الحركات فقط
              </button>
            </div>
          </div>

          <div className="resident-report-summary report-summary">
            <article>
              <span>عدد الأصناف</span>
              <strong>{numberFormatter.format(balanceRows.length)}</strong>
            </article>
            <article>
              <span>إجمالي الوارد</span>
              <strong>
                {numberFormatter.format(
                  balanceRows.reduce((sum, row) => sum + row.incoming, 0),
                )}
              </strong>
            </article>
            <article>
              <span>إجمالي المنصرف</span>
              <strong>
                {numberFormatter.format(
                  balanceRows.reduce((sum, row) => sum + row.outgoing, 0),
                )}
              </strong>
            </article>
            <article>
              <span>إجمالي الرصيد</span>
              <strong>
                {numberFormatter.format(
                  balanceRows.reduce((sum, row) => sum + row.remaining, 0),
                )}
              </strong>
            </article>
            <article>
              <span>قيمة الرصيد المتبقي</span>
              <strong>
                {numberFormatter.format(
                  balanceRows.reduce((sum, row) => sum + row.remainingValue, 0),
                )}
              </strong>
            </article>
          </div>

          <div className="table-wrap resident-report-details report-detail">
            <table className="resident-table">
              <thead>
                <tr>
                  <th>رقم الصنف</th>
                  <th>اسم الصنف</th>
                  <th>السعر</th>
                  <th>الوارد</th>
                  <th>المنصرف</th>
                  <th>الرصيد المتبقي</th>
                  <th>قيمة الوارد</th>
                  <th>قيمة المنصرف</th>
                  <th>قيمة الرصيد</th>
                  {canManage && <th className="no-print">إجراءات</th>}
                </tr>
              </thead>
              <tbody>
                {balanceRows.map((row) => {
                  const isEditing = editingProductNumber === row.product.itemNumber;
                  return (
                    <tr key={row.product.itemNumber}>
                      <td>{row.product.itemNumber}</td>
                      <td>{isEditing ? <input aria-label="اسم الصنف" value={editProductName} onChange={(event) => setEditProductName(event.target.value)} /> : row.product.itemCategory}</td>
                      <td>{isEditing ? <input aria-label="السعر" type="number" min="0" step="any" value={editProductPrice} onChange={(event) => setEditProductPrice(event.target.value)} /> : numberFormatter.format(row.price)}</td>
                      <td>{numberFormatter.format(row.incoming)}</td>
                      <td>{numberFormatter.format(row.outgoing)}</td>
                      <td>{isEditing ? <input aria-label="الرصيد الحالي" type="number" min="0" step="any" value={editProductQuantity} onChange={(event) => setEditProductQuantity(event.target.value)} /> : numberFormatter.format(row.remaining)}</td>
                      <td>{numberFormatter.format(row.incomingValue)}</td>
                      <td>{numberFormatter.format(row.outgoingValue)}</td>
                      <td>{numberFormatter.format(row.remaining * (isEditing ? (Number(editProductPrice) || 0) : row.price))}</td>
                      {canManage && <td className="no-print">
                        {isEditing ? <div className="resident-report-actions">
                          <button className="primary-button" type="button" disabled={saving} onClick={() => void saveProductEdit(row)}>حفظ</button>
                          <button className="secondary-button" type="button" onClick={() => { setEditingProductNumber(null); setEditProductError(""); }}>إلغاء</button>
                          {editProductError && <span role="alert">{editProductError}</span>}
                        </div> : <div className="action-group">
                          <button className="secondary-button" type="button" onClick={() => {
                            setEditingProductNumber(row.product.itemNumber);
                            setEditProductName(row.product.itemCategory);
                            setEditProductPrice(String(row.price));
                            setEditProductQuantity(String(row.remaining));
                            setEditProductError("");
                          }}>تعديل</button>
                          <button className="table-action danger-action" type="button" disabled={saving} onClick={() => void removeProduct({
                            catalogId: row.product.catalogId,
                            itemNumber: row.product.itemNumber,
                            name: row.product.itemCategory,
                          })}>حذف</button>
                        </div>}
                      </td>}
                    </tr>
                  );
                })}
                {!balanceRows.length && (
                  <tr>
                    <td colSpan={9}>
                      <div className="empty-state">
                        أضف صنفًا إلى دليل الثلاجة أولًا.
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
