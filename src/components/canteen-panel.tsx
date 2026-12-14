"use client";

import SearchableSelect from "@/components/searchable-select";

import { useMemo, useState, type FormEvent } from "react";
import {
  deleteCanteenProductAction,
  recordCanteenMovementAction,
  saveCanteenProductAction,
} from "@/app/actions/canteen";
import { localDateValue } from "@/lib/date-format";
import { syncSalesItemsAfterProduct } from "@/lib/canteen-item-sync";
import {
  buildRemainingSerialNumberMap,
  buildSerialNumberMap,
  remapSerialNumber,
  type SerialNumberChange,
} from "@/lib/serial-number-remap";
import PrintBrand from "@/components/print-brand";
import BarcodeScannerModal from "@/components/barcode-scanner-modal";
import type {
  CanteenBundle,
  CanteenMovement,
  CanteenProduct,
} from "@/lib/canteen-types";
import type { CanteenSalesBundle, CanteenSalesItem } from "@/lib/canteen-sales-types";

type CanteenPanelProps = {
  canteen: CanteenBundle;
  salesItems: CanteenSalesItem[];
  persistent: boolean;
  canManage: boolean;
  onCanteenChange: (update: (current: CanteenBundle) => CanteenBundle) => void;
  onSalesChange?: (
    update: (current: CanteenSalesBundle) => CanteenSalesBundle,
  ) => void;
  onOpenMovementLog?: () => void;
};

const numberFormatter = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 2,
});

function currentBalance(
  product: CanteenProduct,
  movements: CanteenMovement[],
) {
  const itemMovements = movements.filter(
    (movement) => movement.itemNumber === product.itemNumber,
  );
  if (itemMovements.length) {
    return itemMovements
      .filter((movement) => !movement.voided)
      .reduce(
        (total, movement) =>
          total + (movement.incoming ?? 0) - (movement.outgoing ?? 0),
        0,
      );
  }
  return product.balance ?? 0;
}

export default function CanteenPanel({
  canteen,
  salesItems,
  persistent,
  canManage,
  onCanteenChange,
  onSalesChange,
  onOpenMovementLog,
}: CanteenPanelProps) {
  const [showProductForm, setShowProductForm] = useState(false);
  const [editingProductNumber, setEditingProductNumber] = useState<
    number | null
  >(null);
  const [productName, setProductName] = useState("");
  const [productPrice, setProductPrice] = useState("");
  const [productBarcode, setProductBarcode] = useState("");
  const [productQuantity, setProductQuantity] = useState("");
  const [productBalance, setProductBalance] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [showIncomingForm, setShowIncomingForm] = useState(false);
  const [incomingItemNumber, setIncomingItemNumber] = useState("");
  const [incomingBarcodeQuery, setIncomingBarcodeQuery] = useState("");
  const [incomingNewName, setIncomingNewName] = useState("");
  const [incomingQuantity, setIncomingQuantity] = useState("");
  const [incomingPrice, setIncomingPrice] = useState("");
  const [incomingDate, setIncomingDate] = useState(localDateValue());
  const [scannerTarget, setScannerTarget] = useState<null | "product" | "incoming">(null);

  function syncLinkedSalesItems(
    product: CanteenProduct,
    previousName?: string,
    salesItem?: CanteenSalesItem | null,
  ) {
    onSalesChange?.((current) => {
      let items = syncSalesItemsAfterProduct(
        current.items,
        product,
        previousName,
      );
      if (salesItem) {
        items = items.some((item) => item.id === salesItem.id)
          ? items.map((item) => (item.id === salesItem.id ? salesItem : item))
          : [...items, salesItem];
      }
      return { ...current, items };
    });
  }

  const balances = useMemo(() => {
    const result = new Map<number, number>();
    for (const product of canteen.products) {
      result.set(
        product.itemNumber,
        currentBalance(product, canteen.movements),
      );
    }
    return result;
  }, [canteen.movements, canteen.products]);

  const movementOptions = useMemo(() => {
    const options: Array<{
      value: string;
      name: string;
      price: number;
      barcode: string;
      stockItemNumber: number | null;
      saleItemId: number | null;
    }> = [];
    const stockNumbers = new Set(
      canteen.products.map((product) => product.itemNumber),
    );
    for (const product of canteen.products) {
      options.push({
        value: `stock:${product.itemNumber}`,
        name: product.name,
        price: product.price,
        barcode: product.barcode ?? "",
        stockItemNumber: product.itemNumber,
        saleItemId: null,
      });
    }
    // أصناف الكانتين المسجلة في شاشة المبيعات تظهر أيضًا في تسجيل الحركة
    // حتى لا يختلف دليل الأصناف بين الشاشتين.
    for (const item of salesItems) {
      if (item.canteenItemNumber !== null && stockNumbers.has(item.canteenItemNumber)) {
        continue;
      }
      options.push({
        value: `sale:${item.id}`,
        name: item.name,
        price: item.price,
        barcode: item.barcode ?? "",
        stockItemNumber: item.canteenItemNumber,
        saleItemId: item.id,
      });
    }
    return options;
  }, [canteen.products, salesItems]);

  const totals = useMemo(() => {
    const remaining = canteen.products.reduce(
      (sum, product) =>
        sum + (balances.get(product.itemNumber) ?? 0),
      0,
    );
    const value = canteen.products.reduce(
      (sum, product) =>
        sum + (balances.get(product.itemNumber) ?? 0) * product.price,
      0,
    );
    const outOfStock = canteen.products.filter(
      (product) => (balances.get(product.itemNumber) ?? 0) <= 0,
    ).length;
    return { remaining, value, outOfStock };
  }, [balances, canteen.products]);

  function resetForm() {
    setShowProductForm(false);
    setEditingProductNumber(null);
    setProductName("");
    setProductPrice("");
    setProductBarcode("");
    setProductQuantity("");
    setProductBalance("");
    setError("");
    setMessage("");
  }

  function startCreate() {
    setEditingProductNumber(null);
    setProductName("");
    setProductPrice("");
    setProductBarcode("");
    setProductQuantity("");
    setProductBalance("");
    setShowProductForm(true);
    setError("");
    setMessage("");
  }

  function startEdit(product: CanteenProduct) {
    if (!canManage) return;
    setEditingProductNumber(product.itemNumber);
    setProductName(product.name);
    setProductPrice(String(product.price));
    setProductBarcode(product.barcode ?? "");
    setProductQuantity("");
    setProductBalance(
      String(balances.get(product.itemNumber) ?? product.balance ?? 0),
    );
    setShowProductForm(true);
    setError("");
    setMessage("");
  }

  function selectIncomingByBarcode(codeInput: string) {
    const code = codeInput.trim();
    if (!code) return "";
    const matched = movementOptions.find(
      (entry) => entry.barcode.trim() === code,
    );
    if (!matched) {
      setError(`لم يتم العثور على صنف بالباركود: ${code}`);
      return "";
    }
    setError("");
    setIncomingItemNumber(matched.value);
    setIncomingNewName(matched.name);
    setIncomingPrice(String(matched.price));
    setIncomingBarcodeQuery("");
    return `تم اختيار: ${matched.name}`;
  }

  async function submitProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    const name = productName.trim().normalize("NFC");
    const price = Number(productPrice);
    const quantity = Number(productQuantity || "0");
    const balance = Number(productBalance || "0");
    if (!name) {
      setError("أدخل اسم الصنف.");
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setError("أدخل سعرًا صحيحًا للصنف.");
      return;
    }
    if (
      editingProductNumber === null &&
      (!Number.isFinite(quantity) || quantity < 0)
    ) {
      setError("أدخل كمية افتتاحية صحيحة.");
      return;
    }
    if (
      editingProductNumber !== null &&
      (!Number.isFinite(balance) || balance < 0)
    ) {
      setError("أدخل رصيدًا صحيحًا للصنف.");
      return;
    }

    setSaving(true);
    const previousProductName =
      editingProductNumber === null
        ? undefined
        : canteen.products.find(
            (item) => item.itemNumber === editingProductNumber,
          )?.name;
    try {
      if (persistent) {
        const result = await saveCanteenProductAction({
          itemNumber: editingProductNumber,
          name,
          price,
          barcode: productBarcode.trim(),
          quantity: editingProductNumber === null ? quantity : undefined,
          balance: editingProductNumber === null ? undefined : balance,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        const savedProduct = result.product;
        const savedMovement = result.movement;
        onCanteenChange((current) => {
          const movements = savedMovement
            ? [...current.movements, savedMovement]
            : current.movements;
          return {
            products:
              editingProductNumber === null
                ? [...current.products, savedProduct]
                : current.products.map((item) =>
                    item.itemNumber === savedProduct.itemNumber
                      ? savedProduct
                      : item,
                  ),
            movements,
          };
        });
        syncLinkedSalesItems(
          savedProduct,
          previousProductName,
          result.salesItem,
        );
      } else {
        const itemNumber =
          editingProductNumber ??
          Math.max(1000, ...canteen.products.map((item) => item.itemNumber)) +
            1;
        const savedProduct: CanteenProduct = {
          id: editingProductNumber ?? itemNumber,
          itemNumber,
          name,
          price,
          barcode: productBarcode.trim(),
          balance: editingProductNumber === null ? quantity : balance,
          needsReview: false,
        };
        onCanteenChange((current) => {
          const existing = current.products.find(
            (item) => item.itemNumber === itemNumber,
          );
          const previousBalance = existing
            ? currentBalance(existing, current.movements)
            : 0;
          const nextBalance = savedProduct.balance ?? 0;
          const difference = nextBalance - previousBalance;
          const adjustment: CanteenMovement | null =
            Math.abs(difference) > 1e-9
              ? {
                  id: Math.min(0, ...current.movements.map((item) => item.id)) - 1,
                  itemNumber,
                  itemName: name,
                  balance: nextBalance,
                  incoming: difference > 0 ? difference : null,
                  incomingDate: difference > 0 ? localDateValue() : null,
                  outgoing: difference < 0 ? -difference : null,
                  outgoingDate: difference < 0 ? localDateValue() : null,
                  recipient: "",
                  issueCategory: "تسوية رصيد",
                  voucherId: null,
                  voided: false,
                  voidReason: "",
                }
              : null;
          return {
            products:
              editingProductNumber === null
                ? [...current.products, savedProduct]
                : current.products.map((item) =>
                    item.itemNumber === itemNumber ? savedProduct : item,
                  ),
            movements: adjustment
              ? [...current.movements, adjustment]
              : current.movements,
          };
        });
        const matchingSalesItem = salesItems.find(
          (item) =>
            item.canteenItemNumber === itemNumber ||
            item.name.trim().toLowerCase() === name.toLowerCase(),
        );
        const demoSalesItem: CanteenSalesItem | null = matchingSalesItem
          ? null
          : {
              id: Math.max(0, ...salesItems.map((item) => item.id)) + 1,
              name,
              price,
              addToResidentAccount: false,
              canteenItemNumber: itemNumber,
              categoryId: null,
              categoryName: "",
              needsReview: false,
            };
        syncLinkedSalesItems(
          savedProduct,
          previousProductName,
          demoSalesItem,
        );
      }
      resetForm();
    } catch {
      setError("تعذر حفظ صنف الكانتين. حاول مرة أخرى.");
    } finally {
      setSaving(false);
    }
  }

  async function submitIncoming(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    const quantity = Number(incomingQuantity);
    const price = Number(incomingPrice);
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(price) || price < 0) {
      setError("أدخل كمية وسعرًا صحيحين للوارد.");
      return;
    }
    const selectedOption = movementOptions.find(
      (option) => option.value === incomingItemNumber,
    );
    let existing =
      selectedOption?.stockItemNumber !== null &&
      selectedOption?.stockItemNumber !== undefined
        ? canteen.products.find(
            (item) => item.itemNumber === selectedOption.stockItemNumber,
          )
        : undefined;
    const name =
      existing?.name ??
      selectedOption?.name ??
      incomingNewName.trim().normalize("NFC");
    if (!name) {
      setError("اختر صنفًا أو اكتب اسم الصنف الجديد.");
      return;
    }
    setSaving(true);
    try {
      let itemNumber = existing?.itemNumber;
      if (persistent) {
        if (!existing) {
          const productResult = await saveCanteenProductAction({
            itemNumber: null,
            name,
            price,
            quantity: 0,
          });
          if (!productResult.ok) { setError(productResult.error); return; }
          itemNumber = productResult.product.itemNumber;
          existing = productResult.product;
          onCanteenChange((current) => ({
            ...current,
            products: [...current.products, productResult.product],
          }));
          syncLinkedSalesItems(
            productResult.product,
            undefined,
            productResult.salesItem,
          );
        } else if (existing.price !== price) {
          const productResult = await saveCanteenProductAction({
            itemNumber: existing.itemNumber,
            name: existing.name,
            price,
          });
          if (productResult.ok) {
            onCanteenChange((current) => ({
              ...current,
              products: current.products.map((item) => item.itemNumber === itemNumber ? productResult.product : item),
            }));
            syncLinkedSalesItems(
              productResult.product,
              undefined,
              productResult.salesItem,
            );
          }
        }
        const movementResult = await recordCanteenMovementAction({
          itemNumber: itemNumber!, direction: "in", quantity, movementDate: incomingDate,
          recipient: "", itemCategory: "",
        });
        if (!movementResult.ok) { setError(movementResult.error); return; }
        onCanteenChange((current) => ({ ...current, movements: [...current.movements, movementResult.movement] }));
      } else {
        itemNumber ??= Math.max(1000, ...canteen.products.map((item) => item.itemNumber)) + 1;
        const product: CanteenProduct = existing
          ? { ...existing, price }
          : { id: itemNumber, itemNumber, name, price, balance: 0, needsReview: false };
        const movement: CanteenMovement = {
          id: Math.min(0, ...canteen.movements.map((item) => item.id)) - 1,
          itemNumber, itemName: name, balance: (balances.get(itemNumber) ?? 0) + quantity,
          incoming: quantity, incomingDate, outgoing: null, outgoingDate: null,
          recipient: "", issueCategory: "", voucherId: null, voided: false, voidReason: "",
        };
        onCanteenChange((current) => ({
          products: existing
            ? current.products.map((item) => item.itemNumber === itemNumber ? product : item)
            : [...current.products, product],
          movements: [...current.movements, movement],
        }));
        const matchingSalesItem = salesItems.find(
          (item) =>
            item.canteenItemNumber === itemNumber ||
            item.name.trim().toLowerCase() === name.toLowerCase(),
        );
        const demoSalesItem: CanteenSalesItem | null = matchingSalesItem
          ? null
          : {
              id: Math.max(0, ...salesItems.map((item) => item.id)) + 1,
              name,
              price,
              addToResidentAccount: false,
              canteenItemNumber: itemNumber,
              categoryId: null,
              categoryName: "",
              needsReview: false,
            };
        syncLinkedSalesItems(product, undefined, demoSalesItem);
      }
      setIncomingItemNumber(""); setIncomingNewName(""); setIncomingQuantity("");
      setIncomingPrice(""); setIncomingDate(localDateValue()); setShowIncomingForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذر تسجيل الوارد. حاول مرة أخرى.");
    } finally { setSaving(false); }
  }

  async function deleteProduct(product: CanteenProduct) {
    if (!canManage || saving) return;
    if (
      !window.confirm(
        `حذف الصنف «${product.name}» نهائيًا من مخزون الكانتين؟\n` +
          "ستُحذف أيضًا حركات الوارد والمنصرف وسندات الصرف التابعة له، وأي صنف بيع مرتبط غير مستخدم في فواتير. لا يمكن التراجع.",
      )
    ) {
      return;
    }
    setError("");
    setMessage("");
    setSaving(true);
    try {
      let renumbered: SerialNumberChange[] = [];
      if (persistent) {
        const result = await deleteCanteenProductAction(product.itemNumber);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        renumbered = result.renumbered;
      }
      const serialMap = persistent
        ? buildSerialNumberMap(renumbered)
        : buildRemainingSerialNumberMap(
            canteen.products
              .filter((item) => item.itemNumber !== product.itemNumber)
              .map((item) => item.itemNumber),
          );
      onCanteenChange((current) => ({
        ...current,
        products: current.products
          .filter((item) => item.itemNumber !== product.itemNumber)
          .map((item) => ({
            ...item,
            itemNumber: remapSerialNumber(item.itemNumber, serialMap),
          })),
        movements: current.movements
          .filter((movement) => movement.itemNumber !== product.itemNumber)
          .map((movement) => ({
            ...movement,
            itemNumber: remapSerialNumber(movement.itemNumber, serialMap),
          })),
      }));
      onSalesChange?.((current) => ({
        ...current,
        items: current.items
          .filter(
            (item) => item.canteenItemNumber !== product.itemNumber,
          )
          .map((item) =>
            item.canteenItemNumber === null
              ? item
              : {
                  ...item,
                  canteenItemNumber: remapSerialNumber(
                    item.canteenItemNumber,
                    serialMap,
                  ),
                },
          ),
      }));
      if (editingProductNumber === product.itemNumber) {
        resetForm();
      } else if (editingProductNumber !== null) {
        const nextEditingNumber = remapSerialNumber(
          editingProductNumber,
          serialMap,
        );
        if (nextEditingNumber !== editingProductNumber) {
          setEditingProductNumber(nextEditingNumber);
        }
      }
      setIncomingItemNumber((current) => {
        if (!current.startsWith("stock:")) return current;
        const currentNumber = Number(current.slice("stock:".length));
        if (currentNumber === product.itemNumber) return "";
        const nextNumber = remapSerialNumber(currentNumber, serialMap);
        return nextNumber === currentNumber
          ? current
          : `stock:${nextNumber}`;
      });
      setMessage("تم حذف الصنف وحركاته المرتبطة.");
    } catch {
      setError("تعذر حذف صنف الكانتين. حاول مرة أخرى.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="content-panel inventory-panel canteen-panel">
      <PrintBrand
        title="مخزون الكانتين"
        subtitle="أرصدة أصناف الكانتين وقيمة المخزون"
        meta={[{ label: "عدد الأصناف", value: String(canteen.products.length) }]}
      />
      <div className="panel-heading">
        <div>
          <h3>أرصدة أصناف الكانتين</h3>
          <p>
            تعرض هذه الصفحة الأرصدة فقط. حركات الوارد والمنصرف وسجل التعديلات
            في صفحة «سجل حركات الكانتين».
          </p>
        </div>
        <div className="action-group">
          {canManage && <button className="primary-button" type="button" onClick={() => { setShowIncomingForm((value) => !value); setError(""); }}>
            {showIncomingForm ? "إغلاق تسجيل الوارد" : "تسجيل وارد"}
          </button>}
          {onOpenMovementLog && (
            <button
              className="secondary-button"
              type="button"
              onClick={onOpenMovementLog}
            >
              سجل حركات الكانتين
            </button>
          )}
          {canManage && (
            <button
              className="secondary-button"
              type="button"
              onClick={() => {
                if (showProductForm && editingProductNumber === null) {
                  resetForm();
                } else {
                  startCreate();
                }
              }}
            >
              {showProductForm && editingProductNumber === null
                ? "إلغاء إضافة صنف"
                : "إضافة صنف"}
            </button>
          )}
        </div>
      </div>

      {message && (
        <p className="form-message form-message-success no-print" role="status">
          {message}
        </p>
      )}
      {error && !showProductForm && (
        <p className="form-error inventory-error" role="alert">
          {error}
        </p>
      )}

      {canManage && showIncomingForm && (
        <form className="inventory-form" onSubmit={submitIncoming}>
          <div className="form-field">
            <span>بحث / مسح بالباركود</span>
            <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
              <input
                type="text"
                placeholder="امسح أو اكتب الباركود لاختيار الصنف..."
                value={incomingBarcodeQuery}
                onChange={(event) => setIncomingBarcodeQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    selectIncomingByBarcode(incomingBarcodeQuery);
                  }
                }}
                style={{ flex: 1 }}
              />
              <button
                type="button"
                className="secondary-button"
                onClick={() => setScannerTarget("incoming")}
              >
                📷 مسح بالكاميرا
              </button>
            </div>
          </div>
          <label className="form-field">
            الصنف
            <SearchableSelect
              value={incomingItemNumber}
              required
              onChange={(event) => {
                const val = event.target.value;
                setIncomingItemNumber(val);
                const option = movementOptions.find(
                  (entry) => entry.value === val,
                );
                if (option) {
                  setIncomingNewName(option.name);
                  setIncomingPrice(String(option.price));
                } else {
                  setIncomingNewName("");
                  setIncomingPrice("");
                }
              }}
            >
              <option value="">-- اختر الصنف من دليل الكانتين --</option>
              {movementOptions.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.name} — سعر: {item.price} ج.م
                  {item.stockItemNumber === null
                    ? " — صنف بيع"
                    : ` (رقم ${item.stockItemNumber})`}
                </option>
              ))}
              <option value="new">+ صنف جديد (كتابة اسم جديد)...</option>
            </SearchableSelect>
          </label>
          {incomingItemNumber === "new" && (
            <label className="form-field">
              اسم الصنف الجديد
              <input
                required
                maxLength={160}
                placeholder="اكتب اسم الصنف الجديد..."
                value={incomingNewName}
                onChange={(event) => setIncomingNewName(event.target.value)}
              />
            </label>
          )}
          <label className="form-field">الكمية الواردة<input type="number" min="0.001" step="any" required value={incomingQuantity} onChange={(event) => setIncomingQuantity(event.target.value)} /></label>
          <label className="form-field">سعر الصنف (ج.م)<input type="number" min="0" step="0.01" required value={incomingPrice} onChange={(event) => setIncomingPrice(event.target.value)} /></label>
          <label className="form-field">التاريخ<input type="date" required value={incomingDate} onChange={(event) => setIncomingDate(event.target.value)} /></label>
          <button className="primary-button" disabled={saving}>{saving ? "جارٍ التسجيل..." : "حفظ الوارد"}</button>
        </form>
      )}

      {canManage && showProductForm && (
        <form className="inventory-form" onSubmit={submitProduct}>
          <label className="form-field">
            اسم الصنف
            <input
              autoFocus
              required
              maxLength={160}
              value={productName}
              onChange={(event) => setProductName(event.target.value)}
            />
          </label>
          <label className="form-field">
            سعر الصنف (ج.م)
            <input
              type="number"
              min="0"
              step="0.01"
              required
              value={productPrice}
              onChange={(event) => setProductPrice(event.target.value)}
            />
          </label>
          <div className="form-field">
            <span>الباركود (اختياري)</span>
            <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
              <input
                type="text"
                maxLength={120}
                placeholder="امسح أو اكتب رقم الباركود..."
                value={productBarcode}
                onChange={(event) => setProductBarcode(event.target.value)}
                style={{ flex: 1 }}
              />
              <button
                type="button"
                className="secondary-button"
                onClick={() => setScannerTarget("product")}
              >
                📷 مسح بالكاميرا
              </button>
            </div>
          </div>
          {editingProductNumber === null ? (
            <label className="form-field">
              الكمية الافتتاحية
              <input
                type="number"
                min="0"
                step="any"
                value={productQuantity}
                placeholder="0"
                onChange={(event) => setProductQuantity(event.target.value)}
              />
            </label>
          ) : (
            <label className="form-field">
              الرصيد الحالي
              <input
                type="number"
                min="0"
                step="any"
                required
                value={productBalance}
                onChange={(event) => setProductBalance(event.target.value)}
              />
            </label>
          )}
          <p className="access-note">
            {editingProductNumber === null
              ? "الكمية تُسجَّل كوارد افتتاحي للصنف. المنصرف يُسجَّل من حركات البيع."
              : "تعديل الرصيد يُسجَّل كحركة تسوية في سجل الحركات للحفاظ على التتبع."}
          </p>
          <p className="access-note">
            اسم الصنف وسعره مشتركان مع أصناف البيع. أي تعديل هنا يحدّث صنف
            البيع المرتبط، وتظهر نفس القيمة في كل شاشات الكانتين.
          </p>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="action-group">
            <button
              className="secondary-button"
              type="button"
              onClick={resetForm}
              disabled={saving}
            >
              إلغاء
            </button>
            <button className="primary-button" disabled={saving}>
              {saving
                ? "جارٍ الحفظ..."
                : editingProductNumber === null
                  ? "حفظ الصنف"
                  : "حفظ التعديل"}
            </button>
          </div>
        </form>
      )}

      <div className="inventory-summary">
        <div className="inventory-summary-card">
          <span>أصناف الكانتين</span>
          <strong>{canteen.products.length}</strong>
        </div>
        <div className="inventory-summary-card">
          <span>أصناف بلا رصيد</span>
          <strong>{totals.outOfStock}</strong>
        </div>
        <div className="inventory-summary-card">
          <span>إجمالي الرصيد</span>
          <strong>{numberFormatter.format(totals.remaining)}</strong>
        </div>
        <div className="inventory-summary-card">
          <span>قيمة المخزون</span>
          <strong>{numberFormatter.format(totals.value)} ج.م</strong>
        </div>
      </div>

      <div className="table-wrap">
        <table className="resident-table inventory-table">
          <thead>
            <tr>
              <th scope="col">رقم الصنف</th>
              <th scope="col">اسم الصنف</th>
              <th scope="col">السعر</th>
              <th scope="col">الرصيد الحالي</th>
              <th scope="col">قيمة الرصيد</th>
              <th scope="col">المراجعة</th>
              <th scope="col">الإجراءات</th>
            </tr>
          </thead>
          <tbody>
            {canteen.products.map((product) => {
              const balance = balances.get(product.itemNumber) ?? 0;
              return (
                <tr key={product.itemNumber}>
                  <td>{product.itemNumber}</td>
                  <td>
                    <span>{product.name}</span>
                    {product.barcode ? (
                      <div className="text-[11px] text-slate-500">
                        باركود: {product.barcode}
                      </div>
                    ) : null}
                  </td>
                  <td>{numberFormatter.format(product.price)} ج.م</td>
                  <td>{numberFormatter.format(balance)}</td>
                  <td>{numberFormatter.format(balance * product.price)} ج.م</td>
                  <td>{product.needsReview ? "يحتاج مراجعة" : "سليم"}</td>
                  <td>
                    <button
                      className="table-action"
                      disabled={!canManage || saving}
                      onClick={() => startEdit(product)}
                      type="button"
                    >
                      تعديل
                    </button>
                    <button
                      className="table-action table-action-danger"
                      disabled={!canManage || saving}
                      onClick={() => deleteProduct(product)}
                      type="button"
                    >
                      حذف
                    </button>
                  </td>
                </tr>
              );
            })}
            {!canteen.products.length && (
              <tr>
                <td colSpan={7}>
                  <div className="empty-state">أضف أول صنف للبدء.</div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <BarcodeScannerModal
        open={scannerTarget !== null}
        title={
          scannerTarget === "incoming"
            ? "مسح باركود الوارد"
            : "مسح باركود الصنف"
        }
        onScan={(code) => {
          if (scannerTarget === "product") {
            setProductBarcode(code);
            return `تم التقاط الباركود: ${code}`;
          }
          if (scannerTarget === "incoming") {
            return selectIncomingByBarcode(code);
          }
        }}
        onClose={() => setScannerTarget(null)}
      />
    </section>
  );
}
