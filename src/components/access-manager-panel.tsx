"use client";

import SearchableSelect from "@/components/searchable-select";

import { useEffect, useState } from "react";
import type { DemoUser } from "@/lib/demo-data";
import type { InventoryBundle } from "@/lib/inventory-types";
import {
  removeStaffAccountAction,
  updateUserRoleAndPermissionsAction,
} from "@/app/actions/residents";
import { getAuditLogsAction } from "@/app/actions/audit-logs";
import {
  DASHBOARD_SCREENS,
  withRequiredScreens,
} from "@/lib/access-control";
import AuditLogPanel from "@/components/audit-log-panel";
import type { AuditLogEntry } from "@/lib/audit-log-types";

type Props = {
  users: DemoUser[];
  inventory: InventoryBundle;
  persistent: boolean;
  onUsersChange: (users: DemoUser[]) => void;
  onAddingStaffToggle: () => void;
  addingStaff: boolean;
};

const AVAILABLE_SCREENS = [
  { id: "overview", label: "الرئيسية" },
  { id: "residents", label: "النزلاء" },
  { id: "resident-reports", label: "تقارير النزلاء" },
  { id: "resident-stay-reports", label: "تقارير الإقامة" },
  { id: "resident-search", label: "بحث النزلاء" },
  { id: "rooms", label: "السكن والغرف" },
  { id: "treatment", label: "العلاج" },
  { id: "canteen", label: "مخزون الكانتين" },
  { id: "canteen-reports", label: "سجل حركات الكانتين" },
  { id: "sales", label: "حركات ومبيعات الكانتين" },
  { id: "invoice-reports", label: "مشتريات النزلاء" },
  { id: "meat-sales", label: "مبيعات الثلاجة" },
  { id: "inventory", label: "مخزن الأغذية" },
  { id: "kitchen-withdrawals", label: "سحب المطبخ" },
  { id: "custody", label: "العهد (الموظفون والمركز)" },
  { id: "resident-finance", label: "حسابات النزلاء" },
  { id: "tracking", label: "التتبع العام" },
  { id: "staff", label: "الموظفون" },
  { id: "staff-attendance", label: "الحضور والانصراف" },
  { id: "gate", label: "بوابة الدخول والخروج" },
  { id: "lookups", label: "البيانات المرجعية" },
];

export default function AccessManagerPanel({
  users,
  inventory,
  persistent,
  onUsersChange,
  onAddingStaffToggle,
  addingStaff,
}: Props) {
  const [savingId, setSavingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; msg: string } | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditLogsLoading, setAuditLogsLoading] = useState(persistent);

  async function refreshAuditLogs() {
    if (!persistent) return;
    setAuditLogsLoading(true);
    try {
      setAuditLogs(await getAuditLogsAction());
    } catch {
      // نبقي آخر نسخة محمّلة عند تعذر تحديث السجل.
    } finally {
      setAuditLogsLoading(false);
    }
  }

  useEffect(() => {
    if (!persistent) return;
    let active = true;
    getAuditLogsAction()
      .then((entries) => {
        if (!active) return;
        setAuditLogs(entries);
        setAuditLogsLoading(false);
      })
      .catch(() => {
        if (active) setAuditLogsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [persistent]);

  async function handleUpdateUser(userToUpdate: DemoUser, updates: Partial<DemoUser>) {
    const merged: DemoUser = { ...userToUpdate, ...updates };
    // كل صلاحية تشغيلية تضيف شاشتها تلقائيًا حتى لا تُحفظ صلاحية لا تعمل.
    const updated: DemoUser = {
      ...merged,
      allowedScreens:
        merged.role === "staff"
          ? withRequiredScreens(merged.allowedScreens ?? [], {
              canEditResidents: merged.canEdit,
              canAccessClinic: merged.canAccessClinic,
              canManageCanteen: merged.canManageCanteen,
              canIssueInvoices: merged.canIssueInvoices,
              canManageWarehouse: merged.canManageWarehouse,
              canManageCustody: merged.canManageCustody,
              canManageMeatSales: merged.canManageMeatSales,
              canManageGate: merged.canManageGate,
              canManageKitchenWithdrawals:
                merged.canManageKitchenWithdrawals,
            })
          : merged.allowedScreens,
    };
    const previousUsers = users;

    // تحديث فوري بالواجهة
    const nextUsers = users.map((u) => (u.id === userToUpdate.id ? updated : u));
    onUsersChange(nextUsers);

    if (persistent) {
      setSavingId(userToUpdate.id);
      try {
        const result = await updateUserRoleAndPermissionsAction({
          userId: updated.id,
          role: updated.role,
          canEditResidents: updated.canEdit,
          canAccessClinic: updated.canAccessClinic ?? false,
          canManageCanteen: updated.canManageCanteen ?? false,
          canIssueInvoices: updated.canIssueInvoices ?? false,
          canManageWarehouse: updated.canManageWarehouse ?? false,
          canManageCustody: updated.canManageCustody ?? false,
          canManageMeatSales: updated.canManageMeatSales ?? false,
          canManageGate: updated.canManageGate ?? false,
          canManageKitchenWithdrawals:
            updated.canManageKitchenWithdrawals ?? false,
          allowedScreens: updated.allowedScreens ?? [],
          inventoryCategoryIds: updated.inventoryCategoryIds ?? [],
        });

        if (!result.ok) {
          onUsersChange(previousUsers);
          setFeedback({ type: "error", msg: result.error });
          return;
        }
        onUsersChange(
          nextUsers.map((user) =>
            user.id === result.user.id
              ? { ...result.user, canteenAccess: updated.canteenAccess }
              : user,
          ),
        );

        setFeedback({ type: "success", msg: `تم تحديث صلاحيات ${updated.name} بنجاح.` });
        void refreshAuditLogs();
      } catch {
        onUsersChange(previousUsers);
        setFeedback({ type: "error", msg: "تعذر حفظ الصلاحيات. حاول مرة أخرى." });
      } finally {
        setSavingId(null);
      }
    }
  }

  async function handleRemoveUser(userToRemove: DemoUser) {
    if (userToRemove.role === "admin") return;
    if (!window.confirm(`حذف حساب الموظف ${userToRemove.name}؟ إذا كانت له سجلات تاريخية، سيُوقف تسجيل الدخول مع الاحتفاظ بالسجلات.`)) return;

    setFeedback(null);
    setSavingId(userToRemove.id);
    try {
      if (persistent) {
        const result = await removeStaffAccountAction({ userId: userToRemove.id });
        if (!result.ok) {
          setFeedback({ type: "error", msg: result.error });
          return;
        }
        onUsersChange(users.filter((user) => user.id !== userToRemove.id));
        setFeedback({
          type: "success",
          msg: result.mode === "deleted"
            ? `تم حذف حساب ${userToRemove.name}.`
            : `تم إيقاف حساب ${userToRemove.name} والإبقاء على سجلاته المرتبطة.`,
        });
      } else {
        onUsersChange(users.filter((user) => user.id !== userToRemove.id));
        setFeedback({ type: "success", msg: `تم حذف حساب ${userToRemove.name}.` });
      }
      void refreshAuditLogs();
    } catch {
      setFeedback({ type: "error", msg: "تعذر حذف حساب الموظف. حاول مرة أخرى." });
    } finally {
      setSavingId(null);
    }
  }

  function toggleViewerScreen(user: DemoUser, screenId: string) {
    const currentScreens = user.allowedScreens ?? [];
    const nextScreens = currentScreens.includes(screenId)
      ? currentScreens.filter((s) => s !== screenId)
      : [...currentScreens, screenId];
    handleUpdateUser(user, { allowedScreens: nextScreens });
  }

  function renderScreenPermissions(user: DemoUser) {
    const hasAnyScreen =
      user.allowedScreens?.some((screen) =>
        DASHBOARD_SCREENS.some((knownScreen) => knownScreen === screen),
      ) ?? false;
    return (
      <div className="space-y-4 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3">
        <div>
          <p className="text-xs font-bold text-slate-700">الشاشات المسموح بها:</p>
          <p className="mt-1 text-[11px] text-slate-600">
            اختيار الشاشة يمنح عرض بياناتها وطباعة تقاريرها فقط. التعديل يظل محصورًا في صلاحيات التشغيل المخصصة للموظف.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
          {AVAILABLE_SCREENS.map((screen) => {
            const isChecked = (user.allowedScreens ?? []).includes(screen.id);
            return (
              <label
                key={screen.id}
                className={`flex items-center gap-2 rounded-xl border p-2.5 text-xs font-medium cursor-pointer transition ${
                  isChecked
                    ? "border-teal-500 bg-teal-50/80 text-teal-900 font-bold"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                }`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => toggleViewerScreen(user, screen.id)}
                  disabled={savingId === user.id}
                  className="h-3.5 w-3.5 rounded-sm text-teal-600 focus:ring-teal-500"
                />
                <span>{screen.label}</span>
              </label>
            );
          })}
        </div>
        {user.role !== "admin" && hasAnyScreen && (
          <p className="text-xs font-medium text-teal-800">
            تقتصر شاشات الحساب على الاختيارات أعلاه.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6" dir="rtl">
      {/* رأس اللوحة الإدارية */}
      <div className="rounded-2xl border border-white/60 bg-white/85 p-6 shadow-sm backdrop-blur-md">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-lg bg-teal-100 px-3 py-1 text-xs font-semibold text-teal-800">
              <span>🛡️</span>
              <span>مصفوفة الصلاحيات الثلاثية</span>
            </div>
            <h2 className="mt-2 text-2xl font-bold text-slate-800">
              إدارة صلاحيات المستخدمين والوصول
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              التحكم في رتب المستخدمين (مدير · موظف تشغيلي · زائر بيانات) وتحديد الصلاحيات الفردية لكل شخص على حدة.
            </p>
          </div>

          <button
            onClick={onAddingStaffToggle}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-teal-700"
          >
            <span>➕</span>
            <span>{addingStaff ? "إلغاء الإضافة" : "إضافة حساب جديد"}</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border p-4 text-sm font-medium ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {feedback.type === "success" ? "✓ " : "⚠️ "} {feedback.msg}
        </div>
      )}

      {/* قائمة بطاقات المستخدمين وصلاحياتهم */}
      <div className="space-y-4">
        {users.map((user) => (
          <div
            key={user.id}
            className="overflow-hidden rounded-2xl border border-white/60 bg-white/85 p-6 shadow-sm backdrop-blur-md transition"
          >
            {/* شريط معلومات المستخدم والرتبة */}
            <div className="flex flex-col gap-4 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-100 text-lg font-bold text-teal-800">
                  {user.name.trim().slice(0, 1)}
                </span>
                <div>
                  <h4 className="text-base font-bold text-slate-800">{user.name}</h4>
                  <p className="text-xs text-slate-500">{user.email || "حساب محلي"}</p>
                </div>
              </div>

              {/* محدد الرتبة الثلاثية */}
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">الرتبة:</span>
                <SearchableSelect
                  value={user.role}
                  onChange={(e) =>
                    handleUpdateUser(user, {
                      role: e.target.value as DemoUser["role"],
                    })
                  }
                  className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800 shadow-2xs focus:border-teal-500 focus:outline-hidden"
                >
                  <option value="admin">👑 مدير عام (Admin)</option>
                  <option value="staff">💼 موظف تشغيلي (Staff)</option>
                  <option value="viewer">👁️ زائر ومستعرض بيانات (Viewer)</option>
                </SearchableSelect>
                {user.role !== "admin" && (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={savingId === user.id}
                    onClick={() => void handleRemoveUser(user)}
                  >
                    حذف حساب الموظف
                  </button>
                )}
                {savingId === user.id && (
                  <span className="text-xs text-teal-600 animate-pulse font-medium">جاري الحفظ...</span>
                )}
              </div>
            </div>

            {/* تفاصيل الصلاحيات حسب الرتبة */}
            <div className="pt-4">
              {user.role === "admin" ? (
                <div className="rounded-xl bg-teal-50/70 p-3 text-xs font-semibold text-teal-900 border border-teal-200/50">
                  👑 يمتلك هذا الحساب صلاحيات المدير العام الكاملة على جميع الأقسام، والسجلات، واعتماد أو إلغاء الحركات، وإدارة الحسابات.
                </div>
              ) : user.role === "staff" ? (
                /* صلاحيات الموظف التشغيلية الفردية */
                <div className="space-y-4">
                  <p className="text-xs font-bold text-slate-700">الصلاحيات التشغيلية الممنوحة لهذا الموظف:</p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
                    <label className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 text-xs font-semibold text-slate-800 hover:bg-slate-100/70 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={user.canEdit}
                        onChange={(e) => handleUpdateUser(user, { canEdit: e.target.checked })}
                        className="h-4 w-4 rounded-sm text-teal-600 focus:ring-teal-500"
                      />
                      <span>تعديل وإدارة النزلاء والإقامة</span>
                    </label>

                    <label className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 text-xs font-semibold text-slate-800 hover:bg-slate-100/70 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={user.canAccessClinic ?? false}
                        onChange={(e) => handleUpdateUser(user, { canAccessClinic: e.target.checked })}
                        className="h-4 w-4 rounded-sm text-teal-600 focus:ring-teal-500"
                      />
                      <span>إدارة العيادة وصرف الأدوية (تعديل)</span>
                    </label>

                    <label className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 text-xs font-semibold text-slate-800 hover:bg-slate-100/70 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={user.canManageCanteen ?? false}
                        onChange={(e) => handleUpdateUser(user, { canManageCanteen: e.target.checked, canteenAccess: e.target.checked })}
                        className="h-4 w-4 rounded-sm text-teal-600 focus:ring-teal-500"
                      />
                      <span>مخزون الكانتين وأذون الصرف</span>
                    </label>

                    <label className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 text-xs font-semibold text-slate-800 hover:bg-slate-100/70 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={user.canIssueInvoices ?? false}
                        onChange={(e) => handleUpdateUser(user, { canIssueInvoices: e.target.checked })}
                        className="h-4 w-4 rounded-sm text-teal-600 focus:ring-teal-500"
                      />
                      <span>تسجيل حركات ومبيعات الكانتين</span>
                    </label>

                    <label className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 text-xs font-semibold text-slate-800 hover:bg-slate-100/70 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={user.canManageWarehouse ?? false}
                        onChange={(e) => handleUpdateUser(user, { canManageWarehouse: e.target.checked })}
                        className="h-4 w-4 rounded-sm text-teal-600 focus:ring-teal-500"
                      />
                      <span>إدارة مخزن الأغذية ومصروفات - سلفة مستديمة</span>
                    </label>

                    <label className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 text-xs font-semibold text-slate-800 hover:bg-slate-100/70 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={user.canManageKitchenWithdrawals ?? false}
                        onChange={(e) => handleUpdateUser(user, { canManageKitchenWithdrawals: e.target.checked })}
                        className="h-4 w-4 rounded-sm text-teal-600 focus:ring-teal-500"
                      />
                      <span>إضافة وتعديل حركات سحب المطبخ</span>
                    </label>

                    <label className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 text-xs font-semibold text-slate-800 hover:bg-slate-100/70 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={user.canManageCustody ?? false}
                        onChange={(e) => handleUpdateUser(user, { canManageCustody: e.target.checked })}
                        className="h-4 w-4 rounded-sm text-teal-600 focus:ring-teal-500"
                      />
                      <span>تسليم واسترجاع العهد</span>
                    </label>

                    <label className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 text-xs font-semibold text-slate-800 hover:bg-slate-100/70 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={user.canManageMeatSales ?? false}
                        onChange={(e) => handleUpdateUser(user, { canManageMeatSales: e.target.checked })}
                        className="h-4 w-4 rounded-sm text-teal-600 focus:ring-teal-500"
                      />
                      <span>مبيعات اللحوم والثلاجة</span>
                    </label>

                    <label className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-3 text-xs font-semibold text-slate-800 hover:bg-slate-100/70 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={user.canManageGate ?? false}
                        onChange={(e) => handleUpdateUser(user, { canManageGate: e.target.checked })}
                        className="h-4 w-4 rounded-sm text-teal-600 focus:ring-teal-500"
                      />
                      <span>تسجيل دخول وخروج الزوار بالبوابة</span>
                    </label>
                  </div>

                  <p className="rounded-xl border border-teal-100 bg-teal-50/60 p-2.5 text-[11px] font-medium text-teal-900">
                    تفعيل أي صلاحية يضيف شاشتها المطلوبة تلقائيًا، مثل: مبيعات
                    الكانتين ← «حركات ومبيعات الكانتين»، ومخزن الأغذية ←
                    «مخزن الأغذية».
                  </p>

                  {inventory.categories.some((category) => category.active) &&
                    (() => {
                      const activeCategoryIds = inventory.categories
                        .filter((category) => category.active)
                        .map((category) => category.id);
                      const grantedCategoryIds = user.inventoryCategoryIds ?? [];
                      const hasFullStore =
                        activeCategoryIds.length > 0 &&
                        activeCategoryIds.every((id) =>
                          grantedCategoryIds.includes(id),
                        );
                      return (
                        <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3">
                          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                            <input
                              type="checkbox"
                              checked={hasFullStore}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? [
                                      ...new Set([
                                        ...grantedCategoryIds,
                                        ...activeCategoryIds,
                                      ]),
                                    ]
                                  : grantedCategoryIds.filter(
                                      (id) => !activeCategoryIds.includes(id),
                                    );
                                void handleUpdateUser(user, {
                                  inventoryCategoryIds: next,
                                });
                              }}
                              className="h-3.5 w-3.5 rounded-sm text-teal-600 focus:ring-teal-500"
                            />
                            <span>الوصول إلى مخزن الأغذية كاملًا</span>
                          </label>
                          <p className="mt-1.5 text-[11px] text-slate-500">
                            مخزن الأغذية مخزن واحد بلا فئات ظاهرة. بدون هذا
                            الاختيار يظل الموظف محتاجًا إلى منح وصول منفصل.
                          </p>
                        </div>
                      );
                    })()}
                </div>
              ) : (
                /* صلاحيات زائر ومستعرض البيانات (قراءة وتصدير فقط) */
                <div className="space-y-4">
                  <div className="rounded-xl bg-amber-50/70 p-3 text-xs font-semibold text-amber-900 border border-amber-200/50">
                    👁️ الزائر يرى كل بيانات الشاشات التي يحددها المسؤول أدناه، ويمكنه الطباعة والتصدير فقط. لا يستطيع الإضافة أو التعديل أو الحذف؛ لا يحتاج صلاحيات التشغيل لمشاهدة الشاشة.
                  </div>
                </div>
              )}
              {renderScreenPermissions(user)}
            </div>
          </div>
        ))}

        {persistent && (
          <AuditLogPanel
            entries={auditLogs}
            loading={auditLogsLoading}
            onRefresh={() => void refreshAuditLogs()}
          />
        )}
      </div>
    </div>
  );
}
