"use client";

import SearchableSelect from "@/components/searchable-select";

import { useMemo, useState, type FormEvent } from "react";
import {
  deleteKitchenWithdrawalItemAction,
  deleteKitchenWithdrawalMovementAction,
  recordKitchenWithdrawalMovementAction,
  saveKitchenWithdrawalItemAction,
  setKitchenWithdrawalItemActiveAction,
  updateKitchenWithdrawalMovementAction,
} from "@/app/actions/kitchen-withdrawals";
import PrintBrand from "@/components/print-brand";
import { formatDate, localDateValue } from "@/lib/date-format";
import { createDemoId } from "@/lib/inventory-demo-data";
import { printCurrentView } from "@/lib/print";
import { sortByDateKey, useSortPreferences } from "@/lib/sort-preferences";
import type {
  KitchenWithdrawalBundle,
  KitchenWithdrawalDirection,
  KitchenWithdrawalItem,
  KitchenWithdrawalMovement,
} from "@/lib/kitchen-withdrawals-types";
import {
  buildKitchenWithdrawalBundle,
  latestKitchenIncomingPrice,
  validateKitchenWithdrawalMovements,
} from "@/lib/kitchen-withdrawals-utils";

type KitchenWithdrawalsPanelProps = {
  bundle: KitchenWithdrawalBundle;
  persistent: boolean;
  canManage: boolean;
  onBundleChange: (
    update: (current: KitchenWithdrawalBundle) => KitchenWithdrawalBundle,
  ) => void;
};

type MovementKindFilter = "all" | KitchenWithdrawalDirection;

const money = new Intl.NumberFormat("ar-EG", { maximumFractionDigits: 2 });
const quantityFormat = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 3,
});

export default function KitchenWithdrawalsPanel({
  bundle,
  persistent,
  canManage,
  onBundleChange,
}: KitchenWithdrawalsPanelProps) {
  const [showItemForm, setShowItemForm] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [itemName, setItemName] = useState("");
  const [itemUnit, setItemUnit] = useState("وحدة");

  const [showMovementForm, setShowMovementForm] = useState(false);
  const [editingMovementId, setEditingMovementId] = useState<string | null>(
    null,
  );
  const [movementItemId, setMovementItemId] = useState("");
  const [movementDirection, setMovementDirection] =
    useState<KitchenWithdrawalDirection>("in");
  const [movementQuantity, setMovementQuantity] = useState("");
  const [movementUnitPrice, setMovementUnitPrice] = useState("");
  const [movementDate, setMovementDate] = useState(localDateValue());
  const [movementRecipient, setMovementRecipient] = useState("");
  const [movementNote, setMovementNote] = useState("");

  const [filterItemId, setFilterItemId] = useState("all");
  const [filterDirection, setFilterDirection] =
    useState<MovementKindFilter>("all");
  const [filterStart, setFilterStart] = useState("");
  const [filterEnd, setFilterEnd] = useState("");

  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [sortPrefs] = useSortPreferences();

  const activeItems = useMemo(
    () => bundle.items.filter((item) => item.active),
    [bundle.items],
  );
  const balanceByItem = useMemo(
    () => new Map(bundle.balances.map((balance) => [balance.itemId, balance])),
    [bundle.balances],
  );
  const movementItem = bundle.items.find((item) => item.id === movementItemId);
  const movementBalance =
    balanceByItem.get(movementItemId)?.balance ?? 0;
  const editedMovement =
    bundle.movements.find((movement) => movement.id === editingMovementId) ??
    null;
  // الرصيد الحالي يشمل الحركة قيد التعديل؛ نستبعده قبل معاينة الرصيد الجديد.
  const balanceBeforeMovement =
    editedMovement && editedMovement.itemId === movementItemId
      ? movementBalance -
        (editedMovement.direction === "in"
          ? editedMovement.quantity
          : -editedMovement.quantity)
      : movementBalance;
  const outgoingPrice =
    movementItemId && movementDate
      ? latestKitchenIncomingPrice(
          // لا تحتسب الحركة قيد التعديل كوارد بعد تحويلها إلى منصرف.
          bundle.movements.filter((movement) => movement.id !== editingMovementId),
          movementItemId,
          movementDate,
        )
      : null;
  const draftQuantity = Number(movementQuantity) || 0;
  const balanceAfterMovement =
    movementDirection === "in"
      ? balanceBeforeMovement + draftQuantity
      : balanceBeforeMovement - draftQuantity;

  const visibleMovements = useMemo(() => {
    const filtered = bundle.movements.filter(
      (movement) =>
        (filterItemId === "all" || movement.itemId === filterItemId) &&
        (filterDirection === "all" ||
          movement.direction === filterDirection) &&
        (!filterStart || movement.movementDate >= filterStart) &&
        (!filterEnd || movement.movementDate <= filterEnd),
    );
    return sortByDateKey(
      filtered,
      sortPrefs.displayOrder,
      (movement) => movement.movementDate,
      (movement) => `${movement.createdAt ?? ""}|${movement.id}`,
    );
  }, [
    bundle.movements,
    filterItemId,
    filterDirection,
    filterStart,
    filterEnd,
    sortPrefs.displayOrder,
  ]);

  const totals = useMemo(() => {
    const result = {
      incomingValue: 0,
      outgoingValue: 0,
      incomingQuantity: 0,
      outgoingQuantity: 0,
    };
    for (const movement of visibleMovements) {
      if (movement.direction === "in") {
        result.incomingValue += movement.total;
        result.incomingQuantity += movement.quantity;
      } else {
        result.outgoingValue += movement.total;
        result.outgoingQuantity += movement.quantity;
      }
    }
    return result;
  }, [visibleMovements]);

  const stockValue = bundle.balances.reduce(
    (sum, balance) => sum + balance.stockValue,
    0,
  );

  function resetItemForm() {
    setShowItemForm(false);
    setEditingItemId(null);
    setItemName("");
    setItemUnit("وحدة");
  }

  function startNewItem() {
    setError("");
    setMessage("");
    setEditingItemId(null);
    setItemName("");
    setItemUnit("وحدة");
    setShowItemForm(true);
  }

  function startEditItem(item: KitchenWithdrawalItem) {
    setError("");
    setMessage("");
    setEditingItemId(item.id);
    setItemName(item.name);
    setItemUnit(item.unit);
    setShowItemForm(true);
  }

  async function submitItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    const name = itemName.trim().normalize("NFC");
    const unit = itemUnit.trim().normalize("NFC");
    if (!name || !unit) {
      setError("أدخل اسم الصنف ووحدة القياس.");
      return;
    }
    if (
      bundle.items.some(
        (item) =>
          item.id !== editingItemId &&
          item.name.toLocaleLowerCase("ar") === name.toLocaleLowerCase("ar"),
      )
    ) {
      setError("يوجد صنف بهذا الاسم في سحب المطبخ.");
      return;
    }

    setSaving(true);
    try {
      if (persistent) {
        const result = await saveKitchenWithdrawalItemAction(editingItemId, {
          name,
          unit,
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        onBundleChange(() => result.bundle);
      } else {
        const currentItem = editingItemId
          ? bundle.items.find((item) => item.id === editingItemId)
          : null;
        const nextItem: KitchenWithdrawalItem = {
          id: editingItemId ?? createDemoId(),
          name,
          unit,
          active: currentItem?.active ?? true,
        };
        const nextItems = editingItemId
          ? bundle.items.map((item) =>
              item.id === editingItemId ? nextItem : item,
            )
          : [...bundle.items, nextItem];
        onBundleChange(() =>
          buildKitchenWithdrawalBundle(nextItems, bundle.movements),
        );
      }
      resetItemForm();
      setMessage("تم حفظ الصنف.");
    } catch {
      setError("تعذر حفظ الصنف. تحقق من البيانات وحاول مرة أخرى.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleItemActive(item: KitchenWithdrawalItem) {
    setError("");
    setMessage("");
    setSaving(true);
    try {
      if (persistent) {
        const result = await setKitchenWithdrawalItemActiveAction(
          item.id,
          !item.active,
        );
        if (!result.ok) {
          setError(result.error);
          return;
        }
        onBundleChange(() => result.bundle);
      } else {
        const nextItems = bundle.items.map((row) =>
          row.id === item.id ? { ...row, active: !row.active } : row,
        );
        onBundleChange(() =>
          buildKitchenWithdrawalBundle(nextItems, bundle.movements),
        );
      }
      setMessage(item.active ? "تم إيقاف الصنف." : "تم تفعيل الصنف.");
    } catch {
      setError("تعذر تغيير حالة الصنف.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteItem(item: KitchenWithdrawalItem) {
    if (
      !window.confirm(
        `حذف صنف «${item.name}» نهائيًا من سحب المطبخ؟`,
      )
    ) {
      return;
    }
    setError("");
    setMessage("");
    setSaving(true);
    try {
      if (persistent) {
        const result = await deleteKitchenWithdrawalItemAction(item.id);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        onBundleChange(() => result.bundle);
      } else {
        if (bundle.movements.some((movement) => movement.itemId === item.id)) {
          setError("لا يمكن حذف صنف له حركات مسجلة. أوقفه بدلًا من الحذف.");
          return;
        }
        onBundleChange(() =>
          buildKitchenWithdrawalBundle(
            bundle.items.filter((row) => row.id !== item.id),
            bundle.movements,
          ),
        );
      }
      setMessage("تم حذف الصنف.");
    } catch {
      setError("تعذر حذف الصنف.");
    } finally {
      setSaving(false);
    }
  }

  function resetMovementForm() {
    setShowMovementForm(false);
    setEditingMovementId(null);
    setMovementItemId("");
    setMovementDirection("in");
    setMovementQuantity("");
    setMovementUnitPrice("");
    setMovementDate(localDateValue());
    setMovementRecipient("");
    setMovementNote("");
  }

  function startNewMovement(direction: KitchenWithdrawalDirection) {
    setError("");
    setMessage("");
    setEditingMovementId(null);
    setMovementItemId(activeItems[0]?.id ?? "");
    setMovementDirection(direction);
    setMovementQuantity("");
    setMovementUnitPrice("");
    setMovementDate(localDateValue());
    setMovementRecipient("");
    setMovementNote("");
    setShowMovementForm(true);
  }

  function startEditMovement(movement: KitchenWithdrawalMovement) {
    setError("");
    setMessage("");
    setEditingMovementId(movement.id);
    setMovementItemId(movement.itemId);
    setMovementDirection(movement.direction);
    setMovementQuantity(String(movement.quantity));
    setMovementUnitPrice(
      movement.direction === "in" ? String(movement.unitPrice) : "",
    );
    setMovementDate(movement.movementDate);
    setMovementRecipient(movement.recipient);
    setMovementNote(movement.note);
    setShowMovementForm(true);
  }

  async function submitMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    const quantity = Number(movementQuantity);
    const unitPrice = Number(movementUnitPrice || 0);
    if (!movementItemId) {
      setError("اختر الصنف.");
      return;
    }
    if (!movementDate || !Number.isFinite(quantity) || quantity <= 0) {
      setError("أدخل تاريخًا صحيحًا وكمية أكبر من صفر.");
      return;
    }
    if (
      movementDirection === "in" &&
      (!Number.isFinite(unitPrice) || unitPrice < 0 || !movementUnitPrice)
    ) {
      setError("أدخل سعر الوحدة للوارد.");
      return;
    }

    setSaving(true);
    try {
      if (persistent) {
        const result = editingMovementId
          ? await updateKitchenWithdrawalMovementAction({
              id: editingMovementId,
              itemId: movementItemId,
              direction: movementDirection,
              quantity,
              movementDate,
              unitPrice: movementDirection === "in" ? unitPrice : 0,
              recipient: movementRecipient,
              note: movementNote,
            })
          : await recordKitchenWithdrawalMovementAction({
              itemId: movementItemId,
              direction: movementDirection,
              quantity,
              movementDate,
              unitPrice: movementDirection === "in" ? unitPrice : 0,
              recipient: movementRecipient,
              note: movementNote,
            });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        onBundleChange(() => result.bundle);
      } else {
        const item = bundle.items.find((row) => row.id === movementItemId);
        if (!item) {
          setError("لم يتم العثور على الصنف.");
          return;
        }
        const existingMovement = editingMovementId
          ? bundle.movements.find((row) => row.id === editingMovementId)
          : null;
        const nextMovement: KitchenWithdrawalMovement = {
          id: editingMovementId ?? createDemoId(),
          itemId: item.id,
          itemName: item.name,
          unit: item.unit,
          direction: movementDirection,
          movementDate,
          quantity,
          unitPrice: movementDirection === "in" ? unitPrice : 0,
          total: 0,
          recipient: movementRecipient,
          note: movementNote,
          createdAt: existingMovement?.createdAt ?? new Date().toISOString(),
        };
        const nextMovements = editingMovementId
          ? bundle.movements.map((row) =>
              row.id === editingMovementId ? nextMovement : row,
            )
          : [...bundle.movements, nextMovement];
        const validation = validateKitchenWithdrawalMovements(
          bundle.items,
          nextMovements,
        );
        if (!validation.ok) {
          setError(validation.error);
          return;
        }
        onBundleChange(() =>
          buildKitchenWithdrawalBundle(bundle.items, nextMovements),
        );
      }
      resetMovementForm();
      setMessage(
        editingMovementId ? "تم تعديل الحركة." : "تم تسجيل الحركة.",
      );
    } catch {
      setError("تعذر حفظ الحركة. تحقق من البيانات وحاول مرة أخرى.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteMovement(movement: KitchenWithdrawalMovement) {
    if (
      !window.confirm(
        `حذف حركة ${movement.direction === "in" ? "وارد" : "منصرف"} «${movement.itemName}» بتاريخ ${formatDate(movement.movementDate)}؟`,
      )
    ) {
      return;
    }
    setError("");
    setMessage("");
    setSaving(true);
    try {
      if (persistent) {
        const result = await deleteKitchenWithdrawalMovementAction(movement.id);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        onBundleChange(() => result.bundle);
      } else {
        const nextMovements = bundle.movements.filter(
          (row) => row.id !== movement.id,
        );
        const validation = validateKitchenWithdrawalMovements(
          bundle.items,
          nextMovements,
        );
        if (!validation.ok) {
          setError(validation.error);
          return;
        }
        onBundleChange(() =>
          buildKitchenWithdrawalBundle(bundle.items, nextMovements),
        );
      }
      setMessage("تم حذف الحركة.");
    } catch {
      setError("تعذر حذف الحركة.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="content-panel kitchen-withdrawals-panel">
      <PrintBrand
        title="وارد المطبخ"
        subtitle="الوارد والمنصرف — سجل مستقل عن مخزن الأغذية"
      />
      <div className="panel-heading">
        <div>
          <h3>سحب المطبخ</h3>
          <p>
            دفتر مستقل لتسجيل ما يرد إلى المطبخ وما يُسحب منه. الوارد يُسجل
            بالكمية وسعر الوحدة، والمنصرف يُخصم بالكمية فقط وتُحسب قيمته
            تلقائيًا من آخر سعر وارد. هذه الشاشة منفصلة تمامًا عن مخزن الأغذية
            ولا تؤثر على أرصدته.
          </p>
        </div>
        <div className="action-group no-print">
          {canManage && (
            <>
              <button
                type="button"
                className="primary-button"
                onClick={() => startNewMovement("in")}
                disabled={!activeItems.length}
              >
                تسجيل وارد
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => startNewMovement("out")}
                disabled={!activeItems.length}
              >
                تسجيل منصرف
              </button>
            </>
          )}
          <button
            type="button"
            className="secondary-button"
            onClick={() => printCurrentView({ section: "detail" })}
            title="طباعة جدول حركات سحب المطبخ فقط بدون الملخص والأرصدة"
          >
            طباعة التقرير
          </button>
        </div>
      </div>

      <div className="inventory-summary report-summary">
        <div className="inventory-summary-card">
          <span>قيمة الرصيد الحالي</span>
          <strong>{money.format(stockValue)} ج.م</strong>
        </div>
        <div className="inventory-summary-card">
          <span>قيمة الوارد بالفترة</span>
          <strong>{money.format(totals.incomingValue)} ج.م</strong>
        </div>
        <div className="inventory-summary-card">
          <span>قيمة المنصرف بالفترة</span>
          <strong>{money.format(totals.outgoingValue)} ج.م</strong>
        </div>
        <div className="inventory-summary-card">
          <span>عدد الأصناف النشطة</span>
          <strong>
            {activeItems.length} من {bundle.items.length}
          </strong>
        </div>
      </div>

      {error && (
        <p className="form-error no-print" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="form-message form-message-success no-print" role="status">
          {message}
        </p>
      )}

      {canManage && (
        <>
          <section className="inventory-section-heading no-print">
            <div>
              <h4>أصناف سحب المطبخ</h4>
              <p>
                أضف أصنافًا مستقلة، ويمكن إيقاف الصنف مؤقتًا مع الاحتفاظ
                بحركاته وأرصدته.
              </p>
            </div>
            <button
              type="button"
              className="secondary-button no-print"
              onClick={startNewItem}
            >
              إضافة صنف
            </button>
          </section>
          {showItemForm && (
            <form className="inventory-form no-print" onSubmit={submitItem}>
              <div className="inventory-section-heading">
                <div>
                  <h4>{editingItemId ? "تعديل الصنف" : "صنف جديد"}</h4>
                </div>
              </div>
              <label className="form-field">
                اسم الصنف
                <input
                  maxLength={160}
                  value={itemName}
                  onChange={(event) => setItemName(event.target.value)}
                  required
                />
              </label>
              <label className="form-field">
                وحدة القياس
                <input
                  maxLength={40}
                  value={itemUnit}
                  onChange={(event) => setItemUnit(event.target.value)}
                  placeholder="كجم / لتر / عبوة"
                  required
                />
              </label>
              <div className="action-group">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={resetItemForm}
                  disabled={saving}
                >
                  إلغاء
                </button>
                <button className="primary-button" disabled={saving}>
                  {saving ? "جارٍ الحفظ..." : "حفظ الصنف"}
                </button>
              </div>
            </form>
          )}
        </>
      )}

      {canManage && showMovementForm && (
        <form
          className="inventory-form inventory-item-form no-print"
          onSubmit={submitMovement}
        >
          <div className="inventory-section-heading">
            <div>
              <h4>
                {editingMovementId
                  ? "تعديل حركة سحب المطبخ"
                  : movementDirection === "in"
                    ? "تسجيل وارد جديد"
                    : "تسجيل منصرف جديد"}
              </h4>
              <p>
                {editingMovementId
                  ? "كل الحقول قابلة للتعديل، وسيُعاد التحقق من الأرصدة تلقائيًا."
                  : "لن يسمح النظام بأي منصرف يتجاوز رصيد الصنف في تاريخ الحركة."}
              </p>
            </div>
          </div>
          <label className="form-field">
            الصنف
            <SearchableSelect
              required
              value={movementItemId}
              onChange={(event) => setMovementItemId(event.target.value)}
            >
              <option value="">اختر الصنف</option>
              {(editingMovementId ? bundle.items : activeItems).map((item) => (
                <option
                  key={item.id}
                  value={item.id}
                  disabled={
                    !item.active &&
                    !(
                      editingMovementId &&
                      bundle.movements.find(
                        (movement) => movement.id === editingMovementId,
                      )?.itemId === item.id
                    )
                  }
                >
                  {item.name}
                  {!item.active ? " (موقوف)" : ""}
                </option>
              ))}
            </SearchableSelect>
          </label>
          <label className="form-field">
            نوع الحركة
            <SearchableSelect
              value={movementDirection}
              onChange={(event) =>
                setMovementDirection(
                  event.target.value === "out" ? "out" : "in",
                )
              }
            >
              <option value="in">وارد</option>
              <option value="out">منصرف</option>
            </SearchableSelect>
          </label>
          <label className="form-field">
            الكمية
            <input
              type="number"
              min="0.001"
              step="any"
              required
              value={movementQuantity}
              onChange={(event) => setMovementQuantity(event.target.value)}
            />
          </label>
          {movementDirection === "in" ? (
            <label className="form-field">
              سعر الوحدة
              <input
                type="number"
                min="0"
                step="any"
                required
                value={movementUnitPrice}
                onChange={(event) => setMovementUnitPrice(event.target.value)}
              />
            </label>
          ) : (
            <label className="form-field">
              سعر الوحدة (تلقائي)
              <input
                readOnly
                value={
                  outgoingPrice === null
                    ? "لا يوجد وارد سابق"
                    : `${money.format(outgoingPrice)} ج.م`
                }
              />
            </label>
          )}
          <label className="form-field">
            التاريخ
            <input
              type="date"
              required
              value={movementDate}
              onChange={(event) => setMovementDate(event.target.value)}
            />
          </label>
          {movementDirection === "out" && (
            <label className="form-field">
              المستلم / الجهة (اختياري)
              <input
                maxLength={160}
                value={movementRecipient}
                onChange={(event) => setMovementRecipient(event.target.value)}
              />
            </label>
          )}
          <label className="form-field inventory-note-field">
            ملاحظات
            <input
              maxLength={500}
              value={movementNote}
              onChange={(event) => setMovementNote(event.target.value)}
            />
          </label>
          <p className="form-hint">
            رصيد الصنف الحالي:{" "}
            <strong>{quantityFormat.format(movementBalance)}</strong>{" "}
            {movementItem?.unit ?? ""} — الرصيد بعد الحركة:{" "}
            <strong>{quantityFormat.format(balanceAfterMovement)}</strong>{" "}
            {movementItem?.unit ?? ""}
          </p>
          <div className="action-group">
            <button
              type="button"
              className="secondary-button"
              onClick={resetMovementForm}
              disabled={saving}
            >
              إلغاء
            </button>
            <button className="primary-button" disabled={saving}>
              {saving
                ? "جارٍ الحفظ..."
                : editingMovementId
                  ? "حفظ تعديل الحركة"
                  : "حفظ الحركة"}
            </button>
          </div>
        </form>
      )}

      <div className="report-summary">
        <section className="inventory-section-heading">
          <div>
            <h4>أرصدة أصناف سحب المطبخ</h4>
            <p>الرصيد = إجمالي الوارد − إجمالي المنصرف لكل صنف.</p>
          </div>
        </section>
        <div className="table-wrap">
          <table className="resident-table inventory-table">
          <thead>
            <tr>
              <th>الصنف</th>
              <th>الوحدة</th>
              <th>إجمالي الوارد</th>
              <th>إجمالي المنصرف</th>
              <th>الرصيد</th>
              <th>آخر سعر وارد</th>
              <th>قيمة الرصيد</th>
              <th>الحالة</th>
              {canManage && <th className="no-print">الإجراءات</th>}
            </tr>
          </thead>
          <tbody>
            {bundle.balances.map((balance) => {
              const item = bundle.items.find(
                (row) => row.id === balance.itemId,
              );
              if (!item) return null;
              return (
                <tr key={balance.itemId}>
                  <td>{balance.name}</td>
                  <td>{balance.unit}</td>
                  <td>{quantityFormat.format(balance.totalIn)}</td>
                  <td>{quantityFormat.format(balance.totalOut)}</td>
                  <td>
                    <strong>{quantityFormat.format(balance.balance)}</strong>
                  </td>
                  <td>
                    {balance.lastUnitPrice
                      ? `${money.format(balance.lastUnitPrice)} ج.م`
                      : "—"}
                  </td>
                  <td>{money.format(balance.stockValue)} ج.م</td>
                  <td>{item.active ? "نشط" : "موقوف"}</td>
                  {canManage && (
                    <td className="no-print">
                      <div className="action-group">
                        <button
                          type="button"
                          className="table-action no-print"
                          disabled={saving}
                          onClick={() => startEditItem(item)}
                        >
                          تعديل
                        </button>
                        <button
                          type="button"
                          className="table-action no-print"
                          disabled={saving}
                          onClick={() => void toggleItemActive(item)}
                        >
                          {item.active ? "إيقاف" : "تفعيل"}
                        </button>
                        <button
                          type="button"
                          className="table-action table-action-danger no-print"
                          disabled={saving}
                          onClick={() => void deleteItem(item)}
                        >
                          حذف
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
            {!bundle.balances.length && (
              <tr>
                <td colSpan={canManage ? 9 : 8}>
                  <div className="empty-state">
                    لا توجد أصناف في سحب المطبخ بعد.
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>

      <div className="report-detail">
        <section className="inventory-section-heading">
          <div>
            <h4>
              <span className="print:hidden">حركات سحب المطبخ</span>
              <span className="hidden print:inline">حركات وارد المطبخ</span>
            </h4>
            <p>
              {visibleMovements.length} حركة — وارد{" "}
              {quantityFormat.format(totals.incomingQuantity)}، منصرف{" "}
              {quantityFormat.format(totals.outgoingQuantity)}.
            </p>
          </div>
        </section>
        <div className="filter-list no-print">
        <label className="form-field">
          الصنف
          <SearchableSelect
            value={filterItemId}
            onChange={(event) => setFilterItemId(event.target.value)}
          >
            <option value="all">كل الأصناف</option>
            {bundle.items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </SearchableSelect>
        </label>
        <label className="form-field">
          نوع الحركة
          <SearchableSelect
            value={filterDirection}
            onChange={(event) =>
              setFilterDirection(event.target.value as MovementKindFilter)
            }
          >
            <option value="all">الكل</option>
            <option value="in">وارد</option>
            <option value="out">منصرف</option>
          </SearchableSelect>
        </label>
        <label className="form-field">
          من تاريخ
          <input
            type="date"
            value={filterStart}
            onChange={(event) => setFilterStart(event.target.value)}
          />
        </label>
            <label className="form-field">
              إلى تاريخ
              <input
                type="date"
                value={filterEnd}
                onChange={(event) => setFilterEnd(event.target.value)}
              />
            </label>
          </div>

          <div className="table-wrap">
            <table className="resident-table inventory-table">
          <thead>
            <tr>
              <th>م</th>
              <th>التاريخ</th>
              <th>الصنف</th>
              <th>النوع</th>
              <th>الكمية</th>
              <th>سعر الوحدة</th>
              <th>القيمة</th>
              <th>المستلم / الجهة</th>
              <th>ملاحظات</th>
              {canManage && <th className="no-print">الإجراءات</th>}
            </tr>
          </thead>
          <tbody data-print-chronological="true">
            {visibleMovements.map((movement, index) => (
              <tr key={movement.id}>
                <td data-print-serial>{index + 1}</td>
                <td>{formatDate(movement.movementDate)}</td>
                <td>{movement.itemName}</td>
                <td>{movement.direction === "in" ? "وارد" : "منصرف"}</td>
                <td>
                  {quantityFormat.format(movement.quantity)} {movement.unit}
                </td>
                <td>
                  {movement.unitPrice
                    ? `${money.format(movement.unitPrice)} ج.م`
                    : "—"}
                </td>
                <td>{money.format(movement.total)} ج.م</td>
                <td>{movement.recipient || "—"}</td>
                <td>{movement.note || "—"}</td>
                {canManage && (
                  <td className="no-print">
                    <div className="action-group">
                      <button
                        type="button"
                        className="table-action no-print"
                        disabled={saving}
                        onClick={() => startEditMovement(movement)}
                      >
                        تعديل
                      </button>
                      <button
                        type="button"
                        className="table-action table-action-danger no-print"
                        disabled={saving}
                        onClick={() => void deleteMovement(movement)}
                      >
                        حذف
                      </button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {!visibleMovements.length && (
              <tr>
                <td colSpan={canManage ? 10 : 9}>
                  <div className="empty-state">
                    لا توجد حركات مطابقة للفلاتر المحددة.
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>
    </section>
  );
}
