"use client";

import SearchableSelect from "@/components/searchable-select";

import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import {
  createDemoId,
  demoInventory,
} from "@/lib/inventory-demo-data";
import { demoCanteen } from "@/lib/canteen-demo-data";
import { demoCanteenSales } from "@/lib/canteen-sales-demo-data";
import { demoMeatSales } from "@/lib/meat-sales-demo-data";
import { demoCustody } from "@/lib/custody-demo-data";
import { demoStaffBundle } from "@/lib/staff-demo-data";
import {
  demoResidents,
  demoUsers,
  type DemoUser,
  type Resident,
  type ResidentStatus,
} from "@/lib/demo-data";
import {
  canViewFullResidentProfile,
  canViewResidentChurchData,
  firstAccessibleScreen,
  hasScreenAccess,
  type DashboardScreen,
} from "@/lib/access-control";
import {
  checkOutResidentAction,
  createStaffAccountAction,
  saveResidentAction,
  updateResidentArchiveAction,
} from "@/app/actions/residents";
import { authClient } from "@/lib/auth-client";
import { formatDate, localDateValue } from "@/lib/date-format";
import { sortByDateKey, useSortPreferences } from "@/lib/sort-preferences";
import InventoryPanel from "@/components/inventory-panel";
import type { InventoryBundle } from "@/lib/inventory-types";
import KitchenWithdrawalsPanel from "@/components/kitchen-withdrawals-panel";
import { demoKitchenWithdrawals } from "@/lib/kitchen-withdrawals-demo-data";
import type { KitchenWithdrawalBundle } from "@/lib/kitchen-withdrawals-types";
import CanteenPanel from "@/components/canteen-panel";
import ResidentPicker from "@/components/resident-picker";
import type { CanteenBundle } from "@/lib/canteen-types";
import CanteenReportPanel from "@/components/canteen-report-panel";
import CanteenSalesPanel from "@/components/canteen-sales-panel";
import type { CanteenSalesBundle } from "@/lib/canteen-sales-types";
import InvoiceReportPanel from "@/components/invoice-report-panel";
import ResidentStayReportPanel from "@/components/resident-stay-report-panel";
import MeatSalesPanel from "@/components/meat-sales-panel";
import type { MeatSalesBundle } from "@/lib/meat-sales-types";
import CustodyPanel from "@/components/custody-panel";
import CenterCustodyPanel from "@/components/center-custody-panel";
import type { ResidentCustodyCharge } from "@/lib/center-custody-types";
import type { CustodyBundle } from "@/lib/custody-types";
import ResidentFinancePanel from "@/components/resident-finance-panel";
import { demoResidentFinance } from "@/lib/resident-finance-demo-data";
import type { ResidentFinanceBundle } from "@/lib/resident-finance-types";
import StaffPanel from "@/components/staff-panel";
import StaffAttendancePanel from "@/components/staff-attendance-panel";
import GatePanel from "@/components/gate-panel";
import type { StaffBundle } from "@/lib/staff-types";
import type { StaffAttendanceBundle } from "@/lib/staff-attendance-types";
import type { GateBundle } from "@/lib/gate-types";
import LookupManagerPanel from "@/components/lookup-manager-panel";
import { demoLookupData } from "@/lib/lookup-demo-data";
import type { LookupData } from "@/lib/lookup-types";
import TreatmentPanel from "@/components/treatment-panel";
import { demoTreatmentBundle } from "@/lib/treatment-demo-data";
import type { TreatmentBundle } from "@/lib/treatment-types";
import ExecutiveOverview from "@/components/executive-overview";
import AccessManagerPanel from "@/components/access-manager-panel";
import ResidentStatementModal from "@/components/resident-statement-modal";
import ResidentProfilePrintModal from "@/components/resident-profile-print-modal";
import GlobalTrackingPanel from "@/components/global-tracking-panel";
import ResidentReportsPanel from "@/components/resident-reports-panel";
import ResidentSearchPanel from "@/components/resident-search-panel";
import PrintToolbar from "@/components/print-toolbar";
import PrintBrand from "@/components/print-brand";
import ResidentPhotoManager from "@/components/resident-photo-manager";
import ClassicAccessNavigator from "@/components/classic-access-navigator";
import { normalizeArabicName } from "@/lib/resident-matching";

type View =
  | "overview"
  | "residents"
  | "resident-reports"
  | "resident-search"
  | "treatment"
  | "rooms"
  | "inventory"
  | "kitchen-withdrawals"
  | "custody"
  | "resident-finance"
  | "canteen"
  | "canteen-reports"
  | "sales"
  | "invoice-reports"
  | "resident-stay-reports"
  | "meat-sales"
  | "staff"
  | "staff-attendance"
  | "gate"
  | "lookups"
  | "tracking"
  | "access"
  | "no-access";
type StatusFilter = "all" | ResidentStatus | "archived";
type ResidentDraft = Omit<
  Resident,
  | "id"
  | "archived"
  | "nationalId"
  | "treatingDoctorNumber"
  | "treatingDoctorAddress"
  | "rehabilitationTeam"
  | "rehabilitationStage"
  | "trainer"
  | "supervisor"
  | "lecturer"
>;

const emptyDraft: ResidentDraft = {
  fileNumber: "",
  name: "",
  birthDate: "",
  phone: "",
  address: "",
  district: "",
  emergencyContact: "",
  emergencyPhone: "",
  relationship: "",
  admissionDate: "",
  exitDate: "",
  villa: "",
  room: "",
  status: "current",
  maritalStatus: "",
  qualification: "",
  previousExperience: "",
  previousWorkplaces: "",
  church: "",
  confessor: "",
  residentEntry: "",
  relationshipDegree: "",
  entryTime: "",
  exitMethod: "",
  governorate: "",
  residentNumber: "",
  incompleteStay: false,
  followUp: false,
  graduated: false,
  imagePath: "",
};

type NavItem = {
  id: string;
  key: DashboardScreen;
  label: string;
  icon: IconName;
  group: string;
  tab?: string;
};

const navItems: NavItem[] = [
  { id: "home", key: "overview", label: "الرئيسية", icon: "grid", group: "الرئيسية" },

  { id: "residents", key: "residents", label: "النزلاء", icon: "people", group: "النزلاء والإقامة" },
  { id: "resident-search", key: "resident-search", label: "بحث النزلاء", icon: "search", group: "النزلاء والإقامة" },
  { id: "rooms", key: "rooms", label: "السكن والغرف", icon: "room", group: "النزلاء والإقامة" },
  { id: "resident-periods", key: "resident-stay-reports", label: "تقارير الإقامة", icon: "calendar", group: "النزلاء والإقامة" },
  { id: "resident-reports", key: "resident-reports", label: "تقارير النزلاء", icon: "search", group: "النزلاء والإقامة", tab: "names" },

  { id: "food-store", key: "inventory", label: "مخزن الأغذية", icon: "box", group: "المخزن" },
  { id: "kitchen-withdrawals", key: "kitchen-withdrawals", label: "سحب المطبخ", icon: "box", group: "المخزن" },

  { id: "canteen", key: "canteen", label: "مخزون الكانتين", icon: "box", group: "الكانتين" },
  { id: "canteen-report", key: "canteen-reports", label: "سجل حركات الكانتين", icon: "search", group: "الكانتين" },
  { id: "canteen-sales", key: "sales", label: "حركات ومبيعات الكانتين", icon: "box", group: "الكانتين", tab: "history" },
  { id: "resident-purchases", key: "invoice-reports", label: "مشتريات النزلاء", icon: "search", group: "الكانتين" },

  { id: "refrigerator", key: "meat-sales", label: "مبيعات الثلاجة", icon: "box", group: "الثلاجة", tab: "sale" },

  { id: "custody", key: "custody", label: "عهد الموظفين", icon: "box", group: "العهد والأصول", tab: "custody" },
  { id: "center-custody", key: "custody", label: "مصروفات - سلفة مستديمة", icon: "box", group: "العهد والأصول", tab: "center" },

  { id: "resident-finance", key: "resident-finance", label: "حسابات النزلاء", icon: "box", group: "الحسابات والتقارير والحركات" },
  { id: "global-tracking", key: "tracking", label: "التتبع العام", icon: "search", group: "الحسابات والتقارير والحركات" },
  { id: "lookups", key: "lookups", label: "البحث والبيانات المرجعية", icon: "search", group: "الحسابات والتقارير والحركات" },

  { id: "treatment", key: "treatment", label: "العلاج", icon: "pill", group: "الخدمات والموظفون والإدارة" },
  { id: "staff", key: "staff", label: "الموظفون", icon: "people", group: "الخدمات والموظفون والإدارة" },
  { id: "staff-attendance", key: "staff-attendance", label: "الحضور والانصراف", icon: "calendar", group: "الخدمات والموظفون والإدارة" },
  { id: "gate", key: "gate", label: "بوابة الدخول والخروج", icon: "door", group: "الخدمات والموظفون والإدارة" },
  { id: "access", key: "access", label: "إدارة الوصول والتدقيق", icon: "shield", group: "الخدمات والموظفون والإدارة" },
];

function getInitialView(user: DemoUser | undefined): View {
  if (!user) return "no-access";
  const screens = navItems
    .filter((item) => item.key !== "access" || user.role === "admin")
    .map((item) => item.key);
  return (
    firstAccessibleScreen(user.role, user.allowedScreens, screens) ??
    "no-access"
  );
}

const statusFilters: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "الكل" },
  { key: "current", label: "مقيم حاليًا" },
  { key: "departed", label: "غادروا" },
  { key: "archived", label: "الأرشيف" },
];

type IconName =
  | "grid"
  | "people"
  | "pill"
  | "room"
  | "shield"
  | "search"
  | "plus"
  | "close"
  | "edit"
  | "door"
  | "archive"
  | "restore"
  | "calendar"
  | "pin"
  | "phone"
  | "check"
  | "alert"
  | "box";

function Icon({
  name,
  size = 18,
}: {
  name: IconName;
  size?: number;
}) {
  const shapes: Record<IconName, ReactNode> = {
    pill: (
      <>
        <path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z" />
        <path d="m8.5 8.5 7 7" />
      </>
    ),
    grid: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </>
    ),
    people: (
      <>
        <path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="10" cy="7" r="4" />
        <path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </>
    ),
    room: (
      <>
        <path d="M3 20V8l9-5 9 5v12" />
        <path d="M9 20v-6h6v6M3 10h18" />
      </>
    ),
    shield: (
      <>
        <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
        <path d="m9 12 2 2 4-4" />
      </>
    ),
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4-4" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    close: <path d="m18 6-12 12M6 6l12 12" />,
    edit: (
      <>
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
      </>
    ),
    door: (
      <>
        <path d="M4 21h16M6 21V4l12-2v19" />
        <path d="M14 12h.01" />
      </>
    ),
    archive: (
      <>
        <rect x="3" y="4" width="18" height="4" rx="1" />
        <path d="M5 8v12h14V8M10 12h4" />
      </>
    ),
    restore: (
      <>
        <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
        <path d="M3 3v5h5M12 7v5l3 2" />
      </>
    ),
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M16 3v4M8 3v4M3 10h18" />
      </>
    ),
    pin: (
      <>
        <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
        <circle cx="12" cy="10" r="2.5" />
      </>
    ),
    phone: (
      <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.4 19.4 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 3a2 2 0 0 1-.5 2.1L8 10.1a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.5c1 .3 2 .6 3 .7a2 2 0 0 1 1.6 1.9Z" />
    ),
    check: <path d="m5 12 4 4L19 6" />,
    alert: (
      <>
        <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4M12 17h.01" />
      </>
    ),
    box: (
      <>
        <path d="m12 3 9 5-9 5-9-5 9-5Z" />
        <path d="M3 8v9l9 5 9-5V8M12 13v9" />
      </>
    ),
  };

  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shapes[name]}
    </svg>
  );
}

function initials(name: string) {
  return name.trim().slice(-1);
}

function ResidentAvatar({
  resident,
  className = "person-avatar",
}: {
  resident: Resident;
  className?: string;
}) {
  if (resident.imagePath) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        className={`${className} person-avatar-photo`}
        src={resident.imagePath}
        alt={`صورة ${resident.name}`}
        loading="lazy"
      />
    );
  }
  return (
    <span className={className} aria-hidden="true">
      {initials(resident.name)}
    </span>
  );
}

function displayValue(value: string) {
  return value.trim() || "غير مسجل";
}

function ResidentForm({
  initial,
  checkIn = false,
  basicOnly = false,
  villaOptions,
  churches,
  confessors,
  error,
  onSave,
  onCancel,
}: {
  initial?: Resident;
  checkIn?: boolean;
  basicOnly?: boolean;
  villaOptions: LookupData["villas"];
  churches: string[];
  confessors: string[];
  error: string;
  onSave: (draft: ResidentDraft) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<ResidentDraft>(() => {
    const initialDraft = initial
      ? {
          fileNumber: initial.fileNumber,
          name: initial.name,
          birthDate: initial.birthDate,
          phone: initial.phone,
          address: initial.address,
          district: initial.district,
          emergencyContact: initial.emergencyContact,
          emergencyPhone: initial.emergencyPhone,
          relationship: initial.relationship,
          church: initial.church || "",
          confessor: initial.confessor || "",
          admissionDate: initial.admissionDate,
          exitDate: initial.exitDate,
          villa: initial.villa,
          room: initial.room,
          status: initial.status,
          maritalStatus: initial.maritalStatus || "",
          qualification: initial.qualification || "",
          previousExperience: initial.previousExperience || "",
          previousWorkplaces: initial.previousWorkplaces || "",
          residentEntry: initial.residentEntry || "",
          relationshipDegree: initial.relationshipDegree || "",
          entryTime: initial.entryTime || "",
          exitMethod: initial.exitMethod || "",
          imagePath: initial.imagePath || "",
        }
      : { ...emptyDraft };
    if (checkIn) {
      return {
        ...initialDraft,
        status: "current",
        admissionDate: localDateValue(),
        exitDate: "",
        villa: "",
        room: "",
      };
    }
    return initialDraft;
  });

  function update<K extends keyof ResidentDraft>(
    key: K,
    value: ResidentDraft[K],
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  const churchOptions = churches;
  const confessorOptions = confessors;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave({
      ...draft,
      exitDate:
        draft.status === "current"
          ? ""
          : draft.exitDate || localDateValue(),
    });
  }

  return (
    <form onSubmit={handleSubmit}>
      <div className="modal-content">
        {!basicOnly && (
          <div className="resident-photo-editor">
            <ResidentPhotoManager
              photoUrl={draft.imagePath}
              residentName={draft.name}
              onPhotoChange={(newUrl) => update("imagePath", newUrl)}
            />
          </div>
        )}
        <div className="form-grid">
          <label className="form-field">
            الاسم الكامل *
            <input
              autoFocus
              required
              value={draft.name}
              onChange={(event) => update("name", event.target.value)}
              placeholder="اسم تجريبي"
            />
          </label>
          <label className="form-field">
            رقم الملف *
            <input
              required
              value={draft.fileNumber}
              onChange={(event) => update("fileNumber", event.target.value)}
              placeholder="مثل: D-1009"
            />
          </label>
          {!basicOnly && (
            <>
              <label className="form-field">
                تاريخ الميلاد
                <input
                  type="date"
                  value={draft.birthDate}
                  onChange={(event) => update("birthDate", event.target.value)}
                />
              </label>
              <label className="form-field">
                رقم الهاتف
                <input
                  type="tel"
                  value={draft.phone}
                  onChange={(event) => update("phone", event.target.value)}
                  placeholder="اختياري"
                />
              </label>
              <label className="form-field full">
                العنوان
                <input
                  value={draft.address}
                  onChange={(event) => update("address", event.target.value)}
                  placeholder="اختياري"
                />
              </label>
              <label className="form-field">
                المحافظة / المنطقة
                <input
                  value={draft.district}
                  onChange={(event) => update("district", event.target.value)}
                  placeholder="اختياري"
                />
              </label>
              <label className="form-field">
                جهة اتصال للطوارئ
                <input
                  value={draft.emergencyContact}
                  onChange={(event) =>
                    update("emergencyContact", event.target.value)
                  }
                  placeholder="اختياري"
                />
              </label>
              <label className="form-field">
                هاتف جهة الاتصال
                <input
                  type="tel"
                  value={draft.emergencyPhone}
                  onChange={(event) =>
                    update("emergencyPhone", event.target.value)
                  }
                  placeholder="اختياري"
                />
              </label>
              <label className="form-field">
                صلة القرابة
                <input
                  value={draft.relationship}
                  onChange={(event) =>
                    update("relationship", event.target.value)
                  }
                  placeholder="اختياري"
                />
              </label>
              <label className="form-field">
                الحالة الاجتماعية
                <input
                  value={draft.maritalStatus}
                  onChange={(event) =>
                    update("maritalStatus", event.target.value)
                  }
                  placeholder="أعزب / متزوج / ..."
                />
              </label>
              <label className="form-field">
                صلة القرابة (الدرجة)
                <input
                  value={draft.relationshipDegree}
                  onChange={(event) =>
                    update("relationshipDegree", event.target.value)
                  }
                  placeholder="أولى / ثانية / ..."
                />
              </label>
              <label className="form-field">
                المؤهل الدراسي
                <input
                  value={draft.qualification}
                  onChange={(event) =>
                    update("qualification", event.target.value)
                  }
                  placeholder="المؤهل العلمي"
                />
              </label>
              <label className="form-field">
                الخبرات السابقة
                <input
                  value={draft.previousExperience}
                  onChange={(event) =>
                    update("previousExperience", event.target.value)
                  }
                  placeholder="المهارات والخبرات"
                />
              </label>
              <label className="form-field">
                أماكن العمل السابقة
                <input
                  value={draft.previousWorkplaces}
                  onChange={(event) =>
                    update("previousWorkplaces", event.target.value)
                  }
                  placeholder="الشركات والجهات"
                />
              </label>
              <label className="form-field">
                ساعة الدخول
                <input
                  value={draft.entryTime}
                  onChange={(event) => update("entryTime", event.target.value)}
                  placeholder="مثال: 10:00 صباحًا"
                />
              </label>
              <label className="form-field">
                دخول النزيل (طريقة الدخول)
                <input
                  value={draft.residentEntry}
                  onChange={(event) =>
                    update("residentEntry", event.target.value)
                  }
                  placeholder="بمعرفة الأهل / ..."
                />
              </label>
              <label className="form-field">
                طريقة الخروج
                <input
                  value={draft.exitMethod}
                  onChange={(event) => update("exitMethod", event.target.value)}
                  placeholder="تعافي / خروج بإقرار / ..."
                />
              </label>
            </>
          )}
          <label className="form-field">
            تاريخ الدخول *
            <input
              required
              type="date"
              value={draft.admissionDate}
              onChange={(event) => update("admissionDate", event.target.value)}
            />
          </label>
          {!basicOnly && (
            <>
              <label className="form-field">
                الكنيسة
                <input
                  list="resident-church-options"
                  value={draft.church}
                  onChange={(event) => update("church", event.target.value)}
                  placeholder="ابحث عن كنيسة أو أضف كنيسة جديدة"
                />
                <datalist id="resident-church-options">
                  {churchOptions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </label>
              <label className="form-field">
                أب الاعتراف
                <input
                  list="resident-confessor-options"
                  value={draft.confessor}
                  onChange={(event) => update("confessor", event.target.value)}
                  placeholder="ابحث عن أب اعتراف أو أضف اسمًا جديدًا"
                />
                <datalist id="resident-confessor-options">
                  {confessorOptions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </label>
            </>
          )}
          <label className="form-field">
            الحالة
            <SearchableSelect
              value={draft.status}
              onChange={(event) =>
                update("status", event.target.value as ResidentStatus)
              }
            >
              <option value="current">مقيم حاليًا</option>
              <option value="departed">غادر المركز</option>
            </SearchableSelect>
          </label>
          <label className="form-field">
            الفيلا (N_V)
            <SearchableSelect
              value={draft.villa}
              onChange={(event) => update("villa", event.target.value)}
            >
              <option value="">بدون فيلا</option>
              {!checkIn &&
                initial &&
                draft.villa &&
                !villaOptions.some(
                  (villa) => villa.villaNumber === draft.villa,
                ) && (
                  <option value={draft.villa}>
                    {draft.villa} — قيمة محفوظة
                  </option>
                )}
              {villaOptions.map((villa) => (
                villa.villaNumber !== null ? (
                  <option key={villa.id} value={villa.villaNumber}>
                    {villa.villaNumber}
                  </option>
                ) : null
              ))}
            </SearchableSelect>
          </label>
          <label className="form-field">
            الغرفة
            <input
              value={draft.room}
              onChange={(event) => update("room", event.target.value)}
              placeholder="اختياري"
            />
          </label>
          {draft.status === "departed" && (
            <label className="form-field">
              تاريخ المغادرة
              <input
                type="date"
                value={draft.exitDate}
                onChange={(event) => update("exitDate", event.target.value)}
              />
            </label>
          )}
          <div className="form-hint form-field full">
            أدخل بيانات الشخص وتفاصيل الإقامة، ويمكنك اختيار الكنيسة وأب الاعتراف أو إضافة قيم جديدة.
          </div>
        </div>
        {error && (
          <p className="form-hint" role="alert">
            {error}
          </p>
        )}
        <div className="modal-form-actions">
          <button className="secondary-button" type="button" onClick={onCancel}>
            إلغاء
          </button>
          <button className="primary-button" type="submit">
            <Icon name="check" size={15} />
            حفظ في العرض التجريبي
          </button>
        </div>
      </div>
    </form>
  );
}

const emptyInventory: InventoryBundle = {
  categories: [],
  items: [],
  movements: [],
};
const emptyKitchenWithdrawals: KitchenWithdrawalBundle = {
  items: [],
  movements: [],
  balances: [],
};
const emptyCustody: CustodyBundle = {
  employees: [],
  records: [],
  linkedEmployeeNumber: null,
};
const emptyResidentFinance: ResidentFinanceBundle = {
  records: [],
  unassignedEntries: [],
  stays: [],
};
const emptyTreatment: TreatmentBundle = {
  records: [],
  unassignedEntries: [],
};
const emptyCanteen: CanteenBundle = { products: [], movements: [] };
const emptyCanteenSales: CanteenSalesBundle = {
  items: [],
  categories: [],
  invoices: [],
};
const emptyMeatSales: MeatSalesBundle = {
  catalog: [],
  products: [],
  movements: [],
  invoices: [],
  needsReviewCount: 0,
};
const emptyStaff: StaffBundle = {
  profiles: [],
  employees: [],
  leaveEntries: [],
  accountOptions: [],
  accountLinks: [],
};
const emptyStaffAttendance: StaffAttendanceBundle = {
  entries: [],
  employees: [],
  linkedEmployeeNumber: null,
};
const emptyLookups: LookupData = {
  churches: [],
  governorates: [],
  days: [],
  alternateCategories: [],
  villas: [],
  rooms: [],
};
const emptyGate: GateBundle = {
  visits: [],
  visitors: [],
  residents: [],
  employees: [],
  pendingPhotos: [],
  defaultPhotoRetentionDays: 10,
};
const demoGate: GateBundle = {
  visits: [
    {
      id: "gate-visit-demo-1",
      personKind: "visitor",
      personId: "gate-visitor-demo-1",
      personName: "زائر تجريبي",
      nationalId: "",
      jobTitle: "فنى",
      carNumber: "1234",
      carType: "سيارة ملاكى",
      entryAt: "2026-11-20T10:00:00.000Z",
      exitAt: "2026-11-20T11:30:00.000Z",
      notes: "زيارة تجريبية",
      createdAt: "2026-11-20T10:00:00.000Z",
      photos: [],
    },
  ],
  visitors: [
    {
      id: "gate-visitor-demo-1",
      name: "زائر تجريبي",
      nationalId: "",
      phone: "01000000000",
      jobTitle: "فنى",
      carNumber: "1234",
      carType: "سيارة ملاكى",
      notes: "زيارة تجريبية",
      visitCount: 1,
      lastVisitAt: "2026-11-20T10:00:00.000Z",
    },
  ],
  residents: demoResidents
    .filter((resident) => !resident.archived)
    .map((resident) => ({
      kind: "resident",
      id: resident.id,
      name: resident.name,
      nationalId: resident.nationalId ?? "",
      jobTitle: "نزيل",
      meta: `نزيل · ملف ${resident.fileNumber}`,
    })),
  employees: demoStaffBundle.employees.map((employee) => ({
    kind: "employee",
    id: String(employee.employeeNumber),
    name: employee.employeeName,
    nationalId: "",
    jobTitle: "موظف",
    meta: `موظف · رقم ${employee.employeeNumber}`,
  })),
  pendingPhotos: [],
  defaultPhotoRetentionDays: 10,
};

type CenterDashboardProps = {
  persistent?: boolean;
  initialResidents?: Resident[];
  initialUsers?: DemoUser[];
  initialInventory?: InventoryBundle;
  initialKitchenWithdrawals?: KitchenWithdrawalBundle;
  initialCustody?: CustodyBundle;
  initialResidentFinance?: ResidentFinanceBundle;
  initialCanteen?: CanteenBundle;
  initialSales?: CanteenSalesBundle;
  initialMeatSales?: MeatSalesBundle;
  initialStaffData?: StaffBundle;
  initialStaffAttendance?: StaffAttendanceBundle;
  initialGateData?: GateBundle;
  initialLookups?: LookupData;
  initialTreatment?: TreatmentBundle;
  initialResidentCustodyCharges?: ResidentCustodyCharge[];
  currentUser?: DemoUser;
};

function getActiveUser(user: DemoUser | undefined) {
  if (!user) throw new Error("The current application user is missing.");
  return user;
}

export default function CenterDashboard({
  persistent = false,
  initialResidents,
  initialUsers,
  initialInventory,
  initialKitchenWithdrawals,
  initialCustody,
  initialResidentFinance,
  initialCanteen,
  initialSales,
  initialMeatSales,
  initialStaffData,
  initialStaffAttendance,
  initialGateData,
  initialLookups,
  initialTreatment,
  initialResidentCustodyCharges,
  currentUser,
}: CenterDashboardProps = {}) {
  const router = useRouter();
  const [sortPrefs] = useSortPreferences();
  const [residents, setResidents] = useState(
    initialResidents ?? (persistent ? [] : demoResidents),
  );
  const [users, setUsers] = useState(
    initialUsers ?? (persistent ? [] : demoUsers),
  );
  const [inventory, setInventory] = useState(
    initialInventory ?? (persistent ? emptyInventory : demoInventory),
  );
  const [kitchenWithdrawals, setKitchenWithdrawals] = useState(
    initialKitchenWithdrawals ??
      (persistent ? emptyKitchenWithdrawals : demoKitchenWithdrawals),
  );
  const [custody, setCustody] = useState(
    initialCustody ?? (persistent ? emptyCustody : demoCustody),
  );
  const [residentFinance, setResidentFinance] = useState(
    initialResidentFinance ??
      (persistent ? emptyResidentFinance : demoResidentFinance),
  );
  const [treatment, setTreatment] = useState(
    initialTreatment ?? (persistent ? emptyTreatment : demoTreatmentBundle),
  );
  const [residentCustodyCharges, setResidentCustodyCharges] = useState(
    initialResidentCustodyCharges ?? [],
  );
  const [canteen, setCanteen] = useState(
    initialCanteen ?? (persistent ? emptyCanteen : demoCanteen),
  );
  const [sales, setSales] = useState(
    initialSales ?? (persistent ? emptyCanteenSales : demoCanteenSales),
  );
  const [meatSales, setMeatSales] = useState(
    initialMeatSales ?? (persistent ? emptyMeatSales : demoMeatSales),
  );
  const [staffData, setStaffData] = useState(
    initialStaffData ?? (persistent ? emptyStaff : demoStaffBundle),
  );
  const [staffAttendance, setStaffAttendance] = useState(
    initialStaffAttendance ?? emptyStaffAttendance,
  );
  const gate = initialGateData ?? (persistent ? emptyGate : demoGate);
  const [lookups, setLookups] = useState(
    initialLookups ?? (persistent ? emptyLookups : demoLookupData),
  );
  const [statementResident, setStatementResident] = useState<Resident | null>(null);
  const [profilePrintResident, setProfilePrintResident] = useState<Resident | null>(null);
  const [view, setView] = useState<View>(() =>
    getInitialView(
      currentUser ??
        initialUsers?.[0] ??
        (persistent ? undefined : demoUsers[0]),
    ),
  );
  const [viewTab, setViewTab] = useState<string | null>(() =>
    view === "custody" ? "custody" : null,
  );
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [checkInMode, setCheckInMode] = useState(false);
  const [formError, setFormError] = useState("");
  const [message, setMessage] = useState("");
  const [addingStaff, setAddingStaff] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  useEffect(() => {
    document
      .querySelector<HTMLElement>(".nav-item.active")
      ?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [view, viewTab]);

  useEffect(() => {
    if (!selectedId && !editingId) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (editingId) {
        setEditingId(null);
        setCheckInMode(false);
        setFormError("");
      } else {
        setSelectedId(null);
      }
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [editingId, selectedId]);

  useEffect(() => {
    if (!message) return;
    const timeout = window.setTimeout(() => setMessage(""), 4000);
    return () => window.clearTimeout(timeout);
  }, [message]);

  const activeUser = getActiveUser(currentUser ?? users[0]);
  const activeRole = activeUser.role;
  // التصفية حسب فئات المخزن تتم على الخادم حسب صلاحيات المستخدم،
  // لذلك تعرض الواجهة البيانات التي وصلت فعليًا.
  const activeInventory = inventory;
  const currentEmployeeNumber =
    persistent || activeUser.role === "admin"
      ? custody.linkedEmployeeNumber
      : (staffData.accountLinks.find(
          (link) => link.userId === activeUser.id,
        )?.employeeNumber ?? null);
  // شاشة العهد تمنح عرض كل السجلات لكل من لديه صلاحية الشاشة،
  // والتعديل يظل مشروطًا بصلاحية إدارة العهد.
  const activeCustody = custody;
  const canEdit =
    activeUser.role === "admin" ||
    (activeUser.role === "staff" && Boolean(activeUser.canEdit));
  const canAccessClinic =
    activeUser.role === "admin" ||
    (activeUser.role === "staff" && Boolean(activeUser.canAccessClinic));
  const canIssueInvoices =
    activeUser.role === "admin" ||
    (activeUser.role === "staff" && Boolean(activeUser.canIssueInvoices));
  const canManageWarehouse =
    activeUser.role === "admin" ||
    (activeUser.role === "staff" && Boolean(activeUser.canManageWarehouse));
  const canManageCustody =
    activeUser.role === "admin" ||
    (activeUser.role === "staff" && Boolean(activeUser.canManageCustody));
  const canManageMeatSales =
    activeUser.role === "admin" ||
    (activeUser.role === "staff" && Boolean(activeUser.canManageMeatSales));
  const canManageCanteen =
    activeUser.role === "admin" ||
    (activeUser.role === "staff" && Boolean(activeUser.canManageCanteen));
  const canManageGate =
    activeUser.role === "admin" ||
    (activeUser.role === "staff" && Boolean(activeUser.canManageGate));
  const canManageKitchenWithdrawals =
    activeUser.role === "admin" ||
    (activeUser.role === "staff" &&
      Boolean(activeUser.canManageKitchenWithdrawals));

  // الشاشة لا تُعرض إلا إذا كانت هناك بيانات وصلاحية فعلية لعرضها،
  // حتى لا يصل المستخدم إلى تبويب فارغ.
  const hasScreenPermission = (screenKey: View): boolean => {
    switch (screenKey) {
      case "overview":
      case "residents":
      case "rooms":
      case "staff":
      case "staff-attendance":
      case "gate":
      case "lookups":
      case "tracking":
      case "resident-reports":
      case "resident-search":
      case "resident-stay-reports":
      case "treatment":
      case "canteen":
      case "canteen-reports":
      case "invoice-reports":
      case "sales":
      case "inventory":
      case "kitchen-withdrawals":
      case "custody":
      case "meat-sales":
      case "resident-finance":
        return true;
      case "access":
        return activeUser.role === "admin";
      default:
        return false;
    }
  };

  const isScreenAllowed = (screenKey: View): boolean => {
    if (screenKey === "no-access") return false;
    if (!hasScreenPermission(screenKey)) return false;
    return hasScreenAccess(activeUser.role, activeUser.allowedScreens, screenKey);
  };
  const visibleViews = navItems
    .filter((item) => isScreenAllowed(item.key))
    .map((item) => item.key);
  const canViewResidentReferences = canViewResidentChurchData(
    activeUser.role,
    activeUser.allowedScreens ?? [],
  );
  const selectedResident =
    residents.find((resident) => resident.id === selectedId) ?? null;

  const activeResidents = useMemo(
    () => residents.filter((resident) => !resident.archived),
    [residents],
  );
  const residentChurchReferences = useMemo(() => {
    const names = new Map<string, string>();
    for (const resident of activeResidents) {
      const name = resident.church?.trim();
      if (name) names.set(normalizeArabicName(name), name);
    }
    return [...names.values()].sort((left, right) => left.localeCompare(right, "ar"));
  }, [activeResidents]);
  const residentConfessorReferences = useMemo(() => {
    const names = new Map<string, string>();
    for (const resident of activeResidents) {
      const name = resident.confessor?.trim();
      if (name) names.set(normalizeArabicName(name), name);
    }
    return [...names.values()].sort((left, right) => left.localeCompare(right, "ar"));
  }, [activeResidents]);

  const currentCount = activeResidents.filter(
    (resident) => resident.status === "current",
  ).length;
  const departedCount = activeResidents.filter(
    (resident) => resident.status === "departed",
  ).length;
  const roomCount = new Set(
    activeResidents
      .filter(
        (resident) =>
          resident.status === "current" && resident.room,
      )
      .map((resident) => `${resident.villa}-${resident.room}`),
  ).size;

  const visibleResidents = useMemo(() => {
    const filtered = residents.filter((resident) => {
      const query = search.trim().toLocaleLowerCase("ar");
      const matchesFilter =
        filter === "archived"
          ? resident.archived
          : !resident.archived &&
            (filter === "all" || resident.status === filter);
      const searchableFields =
        activeRole === "admin"
          ? [resident.name, resident.fileNumber, resident.phone]
          : [resident.name, resident.fileNumber];
      const matchesSearch =
        !query ||
        searchableFields
          .join(" ")
          .toLocaleLowerCase("ar")
          .includes(query);
      return matchesFilter && matchesSearch;
    });
    return sortByDateKey(
      filtered,
      sortPrefs.displayOrder,
      (resident) => resident.admissionDate,
      (resident) => resident.name,
    );
  }, [residents, search, filter, activeRole, sortPrefs.displayOrder]);

  const roomGroups = useMemo(() => {
    const groups = new Map<string, Resident[]>();
    activeResidents
      .filter(
        (resident) =>
          resident.status === "current" && (resident.villa || resident.room),
      )
      .forEach((resident) => {
        const key = resident.villa ? `فيلا ${resident.villa}` : "بدون فيلا";
        groups.set(key, [...(groups.get(key) ?? []), resident]);
      });
    return [...groups.entries()].sort(([left], [right]) =>
      left.localeCompare(right, "ar"),
    );
  }, [activeResidents]);

  function openAddForm() {
    setSelectedId(null);
    setFormError("");
    setCheckInMode(false);
    setEditingId("new");
  }

  async function saveResident(draft: ResidentDraft) {
    const fileNumber = draft.fileNumber.trim().normalize("NFC");
    if (!draft.name.trim() || !fileNumber) {
      setFormError("الاسم ورقم الملف مطلوبان.");
      return;
    }
    if (
      draft.status === "departed" &&
      draft.exitDate &&
      draft.exitDate < draft.admissionDate
    ) {
      setFormError("تاريخ المغادرة يجب أن يكون بعد تاريخ الدخول.");
      return;
    }
    const duplicateFileNumber = residents.some(
      (resident) =>
        resident.id !== editingId &&
        resident.fileNumber.trim().normalize("NFC").toLocaleUpperCase("en") ===
          fileNumber.toLocaleUpperCase("en"),
    );
    if (duplicateFileNumber) {
      setFormError("رقم الملف مستخدم بالفعل؛ اختر رقمًا آخر.");
      return;
    }

    setFormError("");
    const normalizedDraft = {
      ...draft,
      name: draft.name.trim(),
      fileNumber,
    };
    const currentResident =
      editingId && editingId !== "new"
        ? residents.find((resident) => resident.id === editingId)
        : undefined;
    const startsNewStay =
      !currentResident ||
      (currentResident.status === "departed" &&
        normalizedDraft.status === "current");
    if (
      normalizedDraft.villa &&
      (startsNewStay || normalizedDraft.villa !== currentResident?.villa) &&
      !lookups.villas.some(
        (villa) =>
          villa.villaNumber === normalizedDraft.villa.normalize("NFC"),
      )
    ) {
      setFormError("اختر رقم فيلا مسجلًا في البيانات المرجعية.");
      return;
    }
    const actionDraft =
      activeUser.role === "admin"
        ? normalizedDraft
        : {
            fileNumber: normalizedDraft.fileNumber,
            name: normalizedDraft.name,
            admissionDate: normalizedDraft.admissionDate,
            exitDate: normalizedDraft.exitDate,
            villa: normalizedDraft.villa,
            room: normalizedDraft.room,
            status: normalizedDraft.status,
          };

    if (persistent) {
      try {
        const result = await saveResidentAction(
          editingId === "new" ? null : editingId,
          actionDraft,
        );
        if (!result.ok) {
          setFormError(result.error);
          return;
        }
        setResidents((current) =>
          editingId === "new"
            ? [result.resident, ...current]
            : current.map((resident) =>
                resident.id === result.resident.id
                  ? result.resident
                  : resident,
              ),
        );
        setSelectedId(result.resident.id);
        setMessage("تم حفظ سجل النزيل في قاعدة البيانات.");
        setEditingId(null);
        setCheckInMode(false);
        return;
      } catch {
        setFormError("تعذر حفظ السجل في قاعدة البيانات. حاول مرة أخرى.");
        return;
      }
    }

    if (editingId === "new") {
      const nextResident: Resident = {
        ...normalizedDraft,
        id: createDemoId(),
        archived: false,
      };
      setResidents((current) => [nextResident, ...current]);
      setSelectedId(nextResident.id);
      setMessage("تمت إضافة السجل إلى بيانات العرض التجريبي.");
    } else if (editingId) {
      setResidents((current) =>
        current.map((resident) =>
          resident.id === editingId
            ? {
                ...resident,
                ...normalizedDraft,
              }
            : resident,
        ),
      );
      setSelectedId(editingId);
      setMessage("تم تحديث السجل في بيانات العرض التجريبي.");
    }
    setEditingId(null);
    setCheckInMode(false);
  }

  async function toggleStay(resident: Resident) {
    if (!canEdit) return;
    if (resident.status === "departed") {
      setSelectedId(null);
      setFormError("");
      setCheckInMode(true);
      setEditingId(resident.id);
      return;
    }
    const today = localDateValue();
    if (persistent) {
      try {
        const result = await checkOutResidentAction(resident.id, today);
        if (!result.ok) {
          setMessage(result.error);
          return;
        }
        setResidents((current) =>
          current.map((item) =>
            item.id === resident.id ? result.resident : item,
          ),
        );
        setSelectedId(null);
        setMessage("تم حفظ المغادرة في قاعدة البيانات.");
      } catch {
        setMessage("تعذر تسجيل المغادرة. حاول مرة أخرى.");
      }
      return;
    }

    setResidents((current) =>
      current.map((item) =>
        item.id === resident.id
          ? {
              ...item,
              status: "departed",
              exitDate: today,
              villa: "",
              room: "",
            }
          : item,
      ),
    );
    setMessage("تم تسجيل المغادرة وإخلاء الغرفة في العرض التجريبي.");
  }

  async function toggleArchive(resident: Resident) {
    if (!canEdit) return;
    const archived = !resident.archived;
    if (persistent) {
      try {
        const result = await updateResidentArchiveAction(
          resident.id,
          archived,
        );
        if (!result.ok) {
          setMessage(result.error);
          return;
        }
      } catch {
        setMessage("تعذر تحديث الأرشيف. حاول مرة أخرى.");
        return;
      }
    }
    setResidents((current) =>
      current.map((item) =>
        item.id === resident.id ? { ...item, archived } : item,
      ),
    );
    setSelectedId(null);
    setMessage(
      archived
        ? "تم نقل السجل إلى الأرشيف التجريبي."
        : "تمت استعادة السجل من الأرشيف التجريبي.",
    );
  }

  function openView(nextView: View, nextTab: string | null = null) {
    if (!isScreenAllowed(nextView)) return;
    setView(nextView);
    setViewTab(nextTab);
    setFilter("all");
    setSearch("");
  }

  async function signOut() {
    if (!persistent) {
      document.cookie =
        "qithara-demo-session=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT";
      router.replace("/sign-in");
      return;
    }
    try {
      const result = await authClient.signOut();
      if (result.error) {
        setMessage("تعذر تسجيل الخروج. حاول مرة أخرى.");
        return;
      }
      router.replace("/sign-in");
    } catch {
      setMessage("تعذر الاتصال بخدمة تسجيل الخروج.");
    }
  }

  const pageTitles: Record<View, string> = {
    "no-access": "لا توجد شاشة متاحة",
    overview: "الرئيسية",
    residents: "النزلاء",
    "resident-reports": "تقرير النزلاء",
    "resident-search": "بحث النزلاء",
    treatment: "العلاج",
    rooms: "السكن والغرف",
    inventory: "مخزن الأغذية",
    "kitchen-withdrawals": "سحب المطبخ",
    custody: "عهد الموظفين",
    "resident-finance": "حسابات النزلاء",
    canteen: "الكانتين",
    "canteen-reports": "سجل حركات الكانتين",
    sales: "حركات ومبيعات الكانتين",
    "invoice-reports": "مشتريات النزلاء",
    "resident-stay-reports": "الفترة الزمنية",
    "meat-sales": "الثلاجة",
    staff: "الموظفون",
    "staff-attendance": "الحضور والانصراف",
    gate: "بوابة الدخول والخروج",
    lookups: "البيانات المرجعية",
    tracking: "التتبع العام",
    access: "إدارة الوصول",
  };
  const pageTitle = pageTitles[view];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <Image
            className="brand-mark"
            src="/david-lyre-logo-v2.svg"
            alt="شعار مركز قيثارة داود"
            width={46}
            height={46}
            priority
          />
          <div>
            <p className="brand-name">مركز قيثارة داود</p>
            <p className="brand-subtitle">نظام إدارة المركز</p>
          </div>
        </div>

        <nav className="nav-list" aria-label="القائمة الرئيسية">
          {navItems
            .filter((item) => isScreenAllowed(item.key))
            .map((item, index, visibleItems) => {
              const previousGroup =
                index > 0 ? visibleItems[index - 1].group : null;
              const isActive =
                view === item.key &&
                (item.tab ?? null) === viewTab;
              return (
                <div className="nav-group" key={item.id}>
                  {item.group !== previousGroup && (
                    <p className="nav-caption">{item.group}</p>
                  )}
                  <button
                    className={`nav-item ${isActive ? "active" : ""}`}
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => openView(item.key, item.tab ?? null)}
                  >
                    <span className="nav-icon">
                      <Icon name={item.icon} size={17} />
                    </span>
                    {item.label}
                  </button>
                </div>
              );
            })}
        </nav>

        <div className="sidebar-note">
          <strong>
            {persistent ? "Neon PostgreSQL" : "نموذج أولي محلي"}
          </strong>
          {persistent
            ? "البيانات محفوظة في قاعدة بيانات المركز."
            : "لا يتصل بقاعدة بيانات ولا يحفظ التغييرات بعد تحديث الصفحة."}
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-copy">
            <h1>إدارة مركز قيثارة داود</h1>
            <p>
              {persistent
                  ? "إدارة النزلاء والإقامة والمخزون والكانتين"
                  : "نسخة تجريبية لإدارة النزلاء والإقامة والمخزون والكانتين"}
            </p>
          </div>
          <div className="topbar-user">
            <div className="avatar" aria-hidden="true">
              {initials(activeUser.name)}
            </div>
            <div className="user-copy">
              <strong>{activeUser.name}</strong>
              <span>
                {activeUser.role === "admin"
                  ? "مدير النظام (كامل الصلاحيات)"
                  : activeUser.role === "viewer"
                    ? "زائر بيانات ومراجع (عرض وتصدير)"
                    : activeUser.canEdit
                      ? "موظف — صلاحية تعديل السجلات"
                      : "موظف — صلاحيات مخصصة"}
              </span>
            </div>
            {persistent && (
              <button
                className="secondary-button account-button"
                type="button"
                onClick={() => setChangingPassword(true)}
              >
                تغيير كلمة المرور
              </button>
            )}
            <button
              className="secondary-button account-button"
              type="button"
              onClick={signOut}
              title="تسجيل الخروج والعودة لشاشة الدخول"
            >
              تسجيل الخروج
            </button>
          </div>
        </header>

        <main className="page-content dashboard-print-area">
          <div className="dashboard-global-print-brand">
            <PrintBrand title={pageTitle} />
          </div>

          {!persistent && <div className="prototype-banner" role="note">
            <span className="banner-mark" aria-hidden="true">
              !
            </span>
            <span>
              {persistent ? (
                <>
                  <strong>قاعدة البيانات جاهزة للعمل.</strong> يمكنك متابعة التسجيل وإدارة بيانات المركز من هنا.
                </>
              ) : (
                <>
                  <strong>بيانات وهمية — لا تستخدم بيانات حقيقية.</strong> هذا
                  نموذج محلي غير منشور؛ لا يوجد تسجيل دخول أو صلاحيات فعلية أو
                  حفظ دائم. صلاحيات المدير والموظفين وفئات المخزون هنا للعرض فقط.
                </>
              )}
            </span>
          </div>}

          <ClassicAccessNavigator
            onNavigate={(targetView, targetTab) =>
              openView(targetView as View, targetTab ?? null)
            }
            visibleViews={visibleViews}
            canIssueInvoices={canIssueInvoices}
            canManageMeatSales={canManageMeatSales}
            canViewResidentReferences={canViewResidentReferences}
            isAdministrator={activeUser.role === "admin"}
          />

          <div className="page-heading">
            <div>
              <h2>{pageTitle}</h2>
              <p>
                {view === "access"
                  ? persistent
                    ? "إضافة الموظفين وإدارة صلاحيات النزلاء والمخزون والكانتين."
                    : "إعدادات توضيحية لحسابات الموظفين وصلاحياتهم."
                  : view === "inventory"
                    ? persistent
                      ? "أرصدة الأصناف وحركاتها حسب فئات الوصول الممنوحة."
                      : "بيانات مخزون وهمية لاختبار العرض والصلاحيات."
                  : view === "canteen"
                    ? persistent
                      ? "أرصدة أصناف الكانتين وقيمة المخزون، والتعديل المباشر للأصناف والأرصدة."
                      : "بيانات كانتين وهمية لاختبار المخزون والصلاحيات."
                  : view === "sales"
                    ? persistent
                      ? "مبيعات الكانتين وحركات النزلاء والدفعات محفوظة مع سجل الإلغاء."
                      : "بيانات مبيعات تجريبية لاختبار الحركات والمخزون."
                  : view === "meat-sales"
                    ? persistent
                      ? "مبيعات اللحوم ودفعاتها وخصم الثلاجة محفوظة في قاعدة البيانات."
                      : "بيانات لحوم وثلاجة وهمية لاختبار البيع والوارد."
                  : view === "staff"
                    ? activeUser.role === "admin"
                      ? "إدارة ملفات الموظفين وسجلات الإجازات وربط حسابات الدخول."
                      : "عرض ملفك الشخصي وسجل إجازاتك المرتبط بحسابك."
                  : view === "staff-attendance"
                    ? "تسجيل الحضور والانصراف مع سجل زمني لكل موظف."
                  : view === "gate"
                    ? "تسجيل دخول وخروج النزلاء والموظفين والزوار مع سجل زمني لكل زيارة."
                  : view === "kitchen-withdrawals"
                    ? persistent
                      ? "دفتر مستقل لوارد ومنصرف المطبخ، وأرصدته محسوبة من الحركات."
                      : "دفتر تجريبي مستقل لوارد ومنصرف المطبخ."
                  : persistent
                    ? "إدارة السجلات والإقامة المحفوظة في قاعدة البيانات."
                    : "متابعة سجلات تجريبية وإدارة الإقامة."}
              </p>
            </div>
            {view === "residents" && (
              <button
                className="primary-button"
                type="button"
                disabled={!canEdit}
                onClick={openAddForm}
              >
                <Icon name="plus" size={16} />
                إضافة نزيل
              </button>
            )}
            <PrintToolbar key={view} />
          </div>

          {view === "no-access" && (
            <div className="content-panel empty-state" role="status">
              لا توجد شاشة مسموح بها لهذا الحساب. اطلب من مدير النظام ضبط
              الصلاحيات.
            </div>
          )}

          {view === "overview" && isScreenAllowed("overview") && (
            <ExecutiveOverview
              residents={residents}
              inventory={activeInventory}
              canteen={canteen}
              sales={sales}
              meatSales={meatSales}
              treatment={treatment}
              residentFinance={residentFinance}
              lookups={lookups}
              visibleViews={visibleViews}
              onNavigate={(targetView, targetTab) =>
                openView(targetView as View, targetTab ?? null)
              }
            />
          )}

          {view === "residents" && (
            <div className="stats-grid">
              <StatCard
                icon="people"
                label="إجمالي السجلات النشطة"
                value={activeResidents.length}
              />
              <StatCard
                icon="room"
                label="النزلاء المقيمون الآن"
                value={currentCount}
              />
              <StatCard
                icon="door"
                label="الغرف المشغولة"
                value={roomCount}
              />
              <StatCard
                icon="calendar"
                label="سجلات المغادرة"
                value={departedCount}
                amber
              />
            </div>
          )}

          {view === "residents" && (
            <section className="list-panel" aria-label="سجلات النزلاء">
              <div className="list-toolbar">
                <label className="search-box">
                  <Icon name="search" size={17} />
                  <span className="sr-only">ابحث باسم النزيل</span>
                  <ResidentPicker
                    residents={residents}
                    value={search}
                    onChange={(value) => setSearch(value)}
                    placeholder="ابحث باسم النزيل..."
                  />
                </label>
                <div className="filter-list" aria-label="تصفية حسب الحالة">
                  {statusFilters.map((item) => (
                    <button
                      className={`filter-chip ${filter === item.key ? "active" : ""}`}
                      key={item.key}
                      type="button"
                      aria-pressed={filter === item.key}
                      onClick={() => setFilter(item.key)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="table-wrap">
                <table className="resident-table">
                  <thead>
                    <tr>
                      <th scope="col" className="print-only-cell">م</th>
                      <th scope="col">النزيل</th>
                      <th scope="col">رقم الملف</th>
                      <th scope="col">الفيلا / الغرفة</th>
                      <th scope="col">تاريخ الدخول</th>
                      <th scope="col">الحالة</th>
                      <th scope="col">التفاصيل</th>
                    </tr>
                  </thead>
                  <tbody data-print-chronological="true">
                    {visibleResidents.map((resident, index) => (
                      <tr key={resident.id}>
                        <td className="print-only-cell" data-print-serial>
                          {index + 1}
                        </td>
                        <td>
                          <div className="person-cell">
                            <ResidentAvatar resident={resident} />
                            <span className="person-info">
                              <strong>{resident.name}</strong>
                              {activeUser.role === "admin" && (
                                <span>
                                  {resident.phone || "بيانات تجريبية"}
                                </span>
                              )}
                            </span>
                          </div>
                        </td>
                        <td className="resident-id">{resident.fileNumber}</td>
                        <td>
                          {resident.villa || resident.room
                            ? `${resident.villa ? `فيلا ${resident.villa}` : ""}${resident.villa && resident.room ? " · " : ""}${resident.room ? `غرفة ${resident.room}` : ""}`
                            : "—"}
                        </td>
                        <td>{formatDate(resident.admissionDate)}</td>
                        <td>
                          <StatusPill resident={resident} />
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                            <button
                              className="table-action"
                              type="button"
                              onClick={() => setSelectedId(resident.id)}
                            >
                              عرض الملف
                            </button>
                            <button
                              className="table-action"
                              style={{
                                backgroundColor: "rgba(37, 99, 235, 0.08)",
                                color: "#1d4ed8",
                                borderColor: "rgba(37, 99, 235, 0.2)",
                              }}
                              type="button"
                              onClick={() => setProfilePrintResident(resident)}
                              title="طباعة الملف الشخصي واستمارة القيد الرسمية A4"
                            >
                              طباعة الملف
                            </button>
                            <button
                              className="table-action"
                              style={{
                                backgroundColor: "rgba(20, 89, 66, 0.08)",
                                color: "var(--green-dark, #10513c)",
                                borderColor: "rgba(20, 89, 66, 0.2)",
                              }}
                              type="button"
                              onClick={() => setStatementResident(resident)}
                              title="كشف الحساب المالي الموحد 360°"
                            >
                              كشف حساب
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {visibleResidents.length === 0 && (
                      <tr>
                        <td colSpan={7}>
                          <div className="empty-state">
                            لا توجد سجلات مطابقة. جرّب تغيير البحث أو التصفية.
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {view === "rooms" && (
            <section className="content-panel">
              <div className="panel-heading">
                <div>
                  <h3>الإقامة الحالية</h3>
                  <p>
                    توزيع تجريبي حسب الفيلا والغرفة؛ لا توجد حدود إشغال مفعّلة.
                  </p>
                </div>
                <span className="status-pill current">
                  {currentCount} مقيم
                </span>
              </div>
              {roomGroups.length ? (
                <div className="room-grid">
                  {roomGroups.map(([villa, villaResidents]) => (
                    <article className="room-card" key={villa}>
                      <h4>{villa}</h4>
                      <div className="room-meta">
                        {villaResidents.length} سجل مقيم
                      </div>
                      <div className="room-residents">
                        {villaResidents.map((resident) => (
                          <div className="room-resident" key={resident.id}>
                            <ResidentAvatar resident={resident} />
                            <span>{resident.name}</span>
                            <span className="muted-cell">
                              {resident.room
                                ? `غرفة ${resident.room}`
                                : "غرفة غير محددة"}
                            </span>
                          </div>
                        ))}
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="empty-state">لا توجد إقامة مسجلة حاليًا.</div>
              )}
            </section>
          )}

          {view === "resident-reports" && isScreenAllowed("resident-reports") && (
            <ResidentReportsPanel
              key={viewTab ?? "names"}
              residents={residents}
              treatment={treatment}
              canViewTreatment={isScreenAllowed("treatment")}
              initialReport={viewTab}
              persistent={persistent}
            />
          )}

          {view === "resident-search" && isScreenAllowed("resident-search") && (
            <ResidentSearchPanel
              residents={residents}
              persistent={persistent}
            />
          )}

          {view === "treatment" && isScreenAllowed("treatment") && (
            <TreatmentPanel
              bundle={treatment}
              residents={residents}
              residentFinance={residentFinance}
              sales={sales}
              custodyCharges={residentCustodyCharges}
              canManage={canAccessClinic}
              onBundleChange={setTreatment}
              onOpenStatement={setStatementResident}
            />
          )}

          {view === "inventory" && isScreenAllowed("inventory") && (
            <InventoryPanel
              inventory={activeInventory}
              persistent={persistent}
              canManage={canManageWarehouse}
              onInventoryChange={setInventory}
            />
          )}

          {view === "kitchen-withdrawals" &&
            isScreenAllowed("kitchen-withdrawals") && (
              <KitchenWithdrawalsPanel
                bundle={kitchenWithdrawals}
                persistent={persistent}
                canManage={canManageKitchenWithdrawals}
                onBundleChange={setKitchenWithdrawals}
              />
            )}

          {view === "custody" && isScreenAllowed("custody") && (
            viewTab === "center" ? (
              <CenterCustodyPanel
                persistent={persistent}
                canManage={canManageWarehouse || canManageCustody}
                residents={residents}
                onResidentChargesChange={setResidentCustodyCharges}
              />
            ) : (
              <CustodyPanel
                key={viewTab ?? "custody"}
                bundle={activeCustody}
                persistent={persistent}
                canManage={canManageWarehouse || canManageCustody}
                currentEmployeeNumber={currentEmployeeNumber}
                onBundleChange={setCustody}
              />
            )
          )}

          {view === "resident-finance" && isScreenAllowed("resident-finance") && (
            <ResidentFinancePanel
              bundle={residentFinance}
              residents={residents}
              sales={sales}
              treatment={treatment}
              custodyCharges={residentCustodyCharges}
              persistent={persistent}
              canManage={activeUser.role === "admin"}
              onBundleChange={setResidentFinance}
              onOpenStatement={setStatementResident}
            />
          )}

          {view === "canteen" && isScreenAllowed("canteen") && (
            <CanteenPanel
              canteen={canteen}
              salesItems={sales.items}
              persistent={persistent}
              canManage={canManageCanteen}
              onCanteenChange={setCanteen}
              onSalesChange={setSales}
              onOpenMovementLog={
                isScreenAllowed("canteen-reports")
                  ? () => openView("canteen-reports")
                  : undefined
              }
            />
          )}

          {view === "canteen-reports" && isScreenAllowed("canteen-reports") && (
            <CanteenReportPanel
              persistent={persistent}
              residents={residents}
              canManage={canManageCanteen && isScreenAllowed("canteen")}
            />
          )}

          {view === "sales" && isScreenAllowed("sales") && (
            <CanteenSalesPanel
              key={viewTab ?? "sale"}
              sales={sales}
              lookups={lookups}
              residents={residents}
              canteen={canteen}
              persistent={persistent}
              canManage={canIssueInvoices}
              initialSection={viewTab}
              onSalesChange={setSales}
              onCanteenChange={setCanteen}
            />
          )}

          {view === "invoice-reports" && isScreenAllowed("invoice-reports") && (
            <InvoiceReportPanel
              persistent={persistent}
              residents={residents}
              canteen={canteen}
              sales={sales}
              onOpenStatement={setStatementResident}
            />
          )}

          {view === "resident-stay-reports" && isScreenAllowed("resident-stay-reports") && (
            <ResidentStayReportPanel persistent={persistent} />
          )}

          {view === "meat-sales" && isScreenAllowed("meat-sales") && (
            <MeatSalesPanel
              key={viewTab ?? "sale"}
              sales={meatSales}
              persistent={persistent}
              canManage={canManageMeatSales}
              initialSection={viewTab}
              onSalesChange={setMeatSales}
            />
          )}

          {view === "staff" && (
            <StaffPanel
              bundle={staffData}
              lookups={lookups}
              users={users}
              currentUser={activeUser}
              persistent={persistent}
              onBundleChange={setStaffData}
              onLookupsChange={setLookups}
            />
          )}

          {view === "staff-attendance" && (
            <StaffAttendancePanel
              bundle={staffAttendance}
              role={activeUser.role}
              persistent={persistent}
              onBundleChange={setStaffAttendance}
            />
          )}

          {view === "gate" && isScreenAllowed("gate") && (
            <GatePanel
              bundle={gate}
              persistent={persistent}
              canManage={canManageGate}
              isAdmin={activeUser.role === "admin"}
            />
          )}

          {view === "lookups" && (
            <LookupManagerPanel
              key={viewTab ?? "resident"}
              lookups={lookups}
              residents={residents}
              staffData={staffData}
              sales={sales}
              currentUser={activeUser}
              persistent={persistent}
              initialReferenceTab={viewTab}
              onLookupsChange={setLookups}
              onResidentsChange={setResidents}
              onStaffDataChange={setStaffData}
              onSalesChange={setSales}
            />
          )}

          {view === "tracking" && (
            <GlobalTrackingPanel
              residents={residents}
              inventory={activeInventory}
              canteen={canteen}
              sales={sales}
              meatSales={meatSales}
              residentFinance={residentFinance}
              treatment={treatment}
              persistent={persistent}
            />
          )}

          {view === "access" && activeUser.role === "admin" && (
            <div style={{ display: "grid", gap: "20px" }}>
              {persistent && addingStaff && (
                <StaffAccountForm
                  onCreated={(newUser) => {
                    setUsers((current) => [
                      ...current,
                      { ...newUser, inventoryCategoryIds: [] },
                    ]);
                    setAddingStaff(false);
                    setMessage(`تم إنشاء حساب ${newUser.name}.`);
                  }}
                  onCancel={() => setAddingStaff(false)}
                />
              )}
              <AccessManagerPanel
                users={users}
                inventory={inventory}
                persistent={persistent}
                onUsersChange={setUsers}
                onAddingStaffToggle={() => setAddingStaff((v) => !v)}
                addingStaff={addingStaff}
              />
            </div>
          )}
        </main>
      </div>

      {message && (
        <div className="toast" role="status">
          {message}
          <button
            className="icon-button"
            type="button"
            aria-label="إغلاق الرسالة"
            onClick={() => setMessage("")}
            style={{ marginInlineStart: 10, verticalAlign: "middle" }}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      {selectedResident && !editingId && (
        <ResidentDetails
          resident={selectedResident}
          canEdit={canEdit}
          basicOnly={!canViewFullResidentProfile(activeUser.role, activeUser.allowedScreens)}
          persistent={persistent}
          onClose={() => setSelectedId(null)}
          onPrintProfile={() => setProfilePrintResident(selectedResident)}
          onOpenStatement={() => setStatementResident(selectedResident)}
          onEdit={() => {
            setFormError("");
            setCheckInMode(false);
            setEditingId(selectedResident.id);
          }}
          onToggleStay={() => toggleStay(selectedResident)}
          onToggleArchive={() => toggleArchive(selectedResident)}
        />
      )}

      {editingId && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setEditingId(null);
              setCheckInMode(false);
              setFormError("");
            }
          }}
        >
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="resident-form-title"
          >
            <div className="modal-header">
              <div>
                <h3 id="resident-form-title">
                  {editingId === "new"
                    ? "إضافة نزيل تجريبي"
                    : checkInMode
                      ? "تسجيل دخول وتحديد الإقامة"
                      : "تعديل البيانات"}
                </h3>
                <p>لا تُدخل بيانات أشخاص حقيقيين في هذا النموذج المحلي.</p>
              </div>
              <button
                className="icon-button"
                type="button"
                aria-label="إغلاق"
                onClick={() => {
                  setEditingId(null);
                  setCheckInMode(false);
                  setFormError("");
                }}
              >
                <Icon name="close" size={17} />
              </button>
            </div>
            <ResidentForm
              key={`${editingId}-${checkInMode}`}
              initial={
                editingId === "new"
                  ? undefined
                  : residents.find((resident) => resident.id === editingId)
              }
              checkIn={checkInMode}
              basicOnly={activeUser.role !== "admin"}
              villaOptions={lookups.villas}
              churches={residentChurchReferences}
              confessors={residentConfessorReferences}
              error={formError}
              onSave={saveResident}
              onCancel={() => {
                setEditingId(null);
                setCheckInMode(false);
                setFormError("");
              }}
            />
          </section>
        </div>
      )}

      {statementResident && (
        <ResidentStatementModal
          resident={statementResident}
          sales={sales}
          treatment={treatment}
          residentFinance={residentFinance}
          custodyCharges={residentCustodyCharges}
          onClose={() => setStatementResident(null)}
        />
      )}

      {profilePrintResident && (
        <ResidentProfilePrintModal
          resident={profilePrintResident}
          onClose={() => setProfilePrintResident(null)}
        />
      )}

      {changingPassword && persistent && (
        <PasswordChangeDialog onClose={() => setChangingPassword(false)} />
      )}
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  amber = false,
}: {
  icon: IconName;
  label: string;
  value: number;
  amber?: boolean;
}) {
  return (
    <article className="stat-card">
      <span className={`stat-icon ${amber ? "amber" : ""}`}>
        <Icon name={icon} size={18} />
      </span>
      <div className="stat-copy">
        <span>{label}</span>
        <strong>{value.toLocaleString("ar-EG")}</strong>
      </div>
    </article>
  );
}

function StatusPill({ resident }: { resident: Resident }) {
  const statusClass = resident.archived
    ? "archived"
    : resident.status === "current"
      ? "current"
      : "departed";
  const label = resident.archived
    ? "مؤرشف"
    : resident.status === "current"
      ? "مقيم"
      : "غادر";
  return <span className={`status-pill ${statusClass}`}>{label}</span>;
}

function ResidentDetails({
  resident,
  canEdit,
  basicOnly,
  persistent,
  onClose,
  onPrintProfile,
  onOpenStatement,
  onEdit,
  onToggleStay,
  onToggleArchive,
}: {
  resident: Resident;
  canEdit: boolean;
  basicOnly: boolean;
  persistent: boolean;
  onClose: () => void;
  onPrintProfile: () => void;
  onOpenStatement: () => void;
  onEdit: () => void;
  onToggleStay: () => void;
  onToggleArchive: () => void;
}) {
  const stayFields: [string, string][] = [
    ["تاريخ الدخول", formatDate(resident.admissionDate)],
    ["تاريخ المغادرة", formatDate(resident.exitDate)],
    [
      "الفيلا / الغرفة",
      [resident.villa && `فيلا ${resident.villa}`, resident.room && `غرفة ${resident.room}`]
        .filter(Boolean)
        .join(" · ") || "غير محدد",
    ],
  ];
  const fields: [string, string][] = basicOnly
    ? stayFields
    : [
        ["تاريخ الميلاد", formatDate(resident.birthDate)],
        ["رقم الهاتف", displayValue(resident.phone)],
        ["الحالة الاجتماعية", displayValue(resident.maritalStatus ?? "")],
        ["المؤهل الدراسي", displayValue(resident.qualification ?? "")],
        ["الخبرات السابقة", displayValue(resident.previousExperience ?? "")],
        ["أماكن العمل السابقة", displayValue(resident.previousWorkplaces ?? "")],
        ["العنوان", displayValue(resident.address)],
        ["المحافظة / المنطقة", displayValue(resident.district)],
        ["الكنيسة", displayValue(resident.church)],
        ["أب الاعتراف", displayValue(resident.confessor)],
        ["جهة اتصال للطوارئ", displayValue(resident.emergencyContact)],
        ["هاتف جهة الاتصال", displayValue(resident.emergencyPhone)],
        ["صلة القرابة", displayValue(resident.relationship)],
        ["صلة القرابة (الدرجة)", displayValue(resident.relationshipDegree ?? "")],
        ...stayFields,
        ["ساعة الدخول", displayValue(resident.entryTime ?? "")],
        ["طريقة الدخول", displayValue(resident.residentEntry ?? "")],
        ["طريقة الخروج", displayValue(resident.exitMethod ?? "")],
      ];

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="resident-details-title"
      >
        <div className="modal-header">
          <div>
            <h3 id="resident-details-title">ملف النزيل</h3>
            <p>{persistent ? "تفاصيل سجل محفوظ" : "تفاصيل سجل تجريبي"}</p>
          </div>
          <button
            className="icon-button"
            type="button"
            aria-label="إغلاق"
            onClick={onClose}
          >
            <Icon name="close" size={17} />
          </button>
        </div>
        <div className="modal-content">
          <div className="detail-person" style={{ display: "flex", gap: "14px", alignItems: "center" }}>
            <ResidentAvatar resident={resident} />
            <div>
              <h4>{resident.name}</h4>
              <p>
                {resident.fileNumber} · <StatusPill resident={resident} />
              </p>
            </div>
          </div>
          <div className="detail-grid">
            {fields.map(([label, value]) => (
              <div className="detail-item" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
        </div>
        {canEdit ? (
          <div className="modal-actions">
            <button
              className="danger-button"
              type="button"
              onClick={onToggleArchive}
            >
              <Icon
                name={resident.archived ? "restore" : "archive"}
                size={15}
              />
              {resident.archived ? "استعادة من الأرشيف" : "نقل إلى الأرشيف"}
            </button>
            <div className="action-group">
              <button
                className="secondary-button"
                type="button"
                onClick={onPrintProfile}
                style={{
                  backgroundColor: "rgba(37, 99, 235, 0.12)",
                  color: "#1d4ed8",
                  fontWeight: 700,
                }}
              >

                طباعة الملف (A4 / PDF)
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={onOpenStatement}
                style={{
                  backgroundColor: "rgba(20, 89, 66, 0.12)",
                  color: "var(--green-dark, #10513c)",
                  fontWeight: 600,
                }}
              >
                <Icon name="box" size={15} />
                كشف الحساب المالي (360°)
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={onToggleStay}
                disabled={resident.archived}
              >
                <Icon name="door" size={15} />
                {resident.status === "current" ? "تسجيل مغادرة" : "تسجيل دخول"}
              </button>
              <button
                className="primary-button"
                type="button"
                onClick={onEdit}
              >
                <Icon name="edit" size={15} />
                تعديل البيانات
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 22px", borderTop: "1px solid var(--line)" }}>
            <p className="read-only-note" style={{ margin: 0 }}>
              {persistent
                ? "حسابك للقراءة فقط. اطلب من المسؤول منحك صلاحية التعديل عند الحاجة."
                : "حساب العرض التجريبي هذا للقراءة فقط. لا توجد صلاحيات حقيقية مفعّلة."}
            </p>
            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              <button
                className="secondary-button"
                type="button"
                onClick={onPrintProfile}
                style={{
                  backgroundColor: "rgba(37, 99, 235, 0.12)",
                  color: "#1d4ed8",
                  fontWeight: 700,
                }}
              >

                طباعة الملف (PDF)
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={onOpenStatement}
                style={{
                  backgroundColor: "rgba(20, 89, 66, 0.12)",
                  color: "var(--green-dark, #10513c)",
                  fontWeight: 600,
                }}
              >
                <Icon name="box" size={15} />
                كشف الحساب المالي (360°)
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function StaffAccountForm({
  onCreated,
  onCancel,
}: {
  onCreated: (user: DemoUser) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const result = await createStaffAccountAction({ name, email, password });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onCreated(result.user);
    } catch {
      setError("تعذر إنشاء الحساب. تحقق من البريد وحاول مرة أخرى.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="staff-account-form" onSubmit={submit}>
      <label className="form-field">
        اسم الموظف
        <input
          required
          maxLength={200}
          autoComplete="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="form-field">
        البريد الإلكتروني
        <input
          required
          type="email"
          maxLength={254}
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
      <label className="form-field">
        كلمة المرور الأولية
        <input
          required
          type="password"
          minLength={12}
          maxLength={128}
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      <p className="access-note">
        الحساب الجديد للقراءة فقط. شارك كلمة المرور الأولية بشكل آمن واطلب من
        الموظف تغييرها بعد تسجيل الدخول.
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
          disabled={submitting}
          onClick={onCancel}
        >
          إلغاء
        </button>
        <button className="primary-button" disabled={submitting}>
          {submitting ? "جارٍ الإنشاء..." : "إنشاء الحساب"}
        </button>
      </div>
    </form>
  );
}

function PasswordChangeDialog({ onClose }: { onClose: () => void }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");
    setSubmitting(true);
    try {
      const result = await authClient.changePassword({
        currentPassword,
        newPassword,
        revokeOtherSessions: true,
      });
      if (result.error) {
        setError("تعذر تغيير كلمة المرور. تحقق من الحالية وحاول مرة أخرى.");
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setSuccess("تم تغيير كلمة المرور وإغلاق الجلسات الأخرى.");
    } catch {
      setError("تعذر الاتصال بخدمة الحسابات. حاول مرة أخرى.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="modal password-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="password-title"
      >
        <div className="modal-header">
          <div>
            <h3 id="password-title">تغيير كلمة المرور</h3>
            <p>استخدم كلمة مرور جديدة لا تقل عن 12 حرفًا.</p>
          </div>
          <button
            className="icon-button"
            type="button"
            aria-label="إغلاق"
            onClick={onClose}
          >
            <Icon name="close" size={17} />
          </button>
        </div>
        <form className="password-form" onSubmit={submit}>
          <label className="form-field">
            كلمة المرور الحالية
            <input
              required
              autoComplete="current-password"
              type="password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </label>
          <label className="form-field">
            كلمة المرور الجديدة
            <input
              required
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
            />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {success && (
            <p className="form-success" role="status">
              {success}
            </p>
          )}
          <div className="action-group">
            <button
              className="secondary-button"
              type="button"
              disabled={submitting}
              onClick={onClose}
            >
              إغلاق
            </button>
            <button className="primary-button" disabled={submitting}>
              {submitting ? "جارٍ التغيير..." : "تغيير كلمة المرور"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
