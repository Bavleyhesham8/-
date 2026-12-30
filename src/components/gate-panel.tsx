"use client";

import SearchableSelect from "@/components/searchable-select";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import QRCode from "qrcode";
import {
  createGateVisitAction,
  deleteGateVisitAction,
  recordGateExitAction,
  updateGateVisitAction,
} from "@/app/actions/gate";
import {
  deletePendingGatePhotoAction,
  extendGatePhotoRetentionAction,
  updateGatePhotoSettingsAction,
} from "@/app/actions/gate-photos";
import type {
  GateBundle,
  GatePersonKind,
  GatePersonOption,
  GatePhoto,
  GateVisit,
} from "@/lib/gate-types";
import { normalizeArabicName } from "@/lib/resident-matching";
import { printCurrentView } from "@/lib/print";
import { sortByDateKey, useSortPreferences } from "@/lib/sort-preferences";

type Props = {
  bundle: GateBundle;
  persistent: boolean;
  canManage: boolean;
  isAdmin: boolean;
};

type ViewingGatePhoto = {
  photo: GatePhoto;
  visitName?: string;
};

const kindLabels: Record<GatePersonKind, string> = {
  resident: "نزيل",
  employee: "موظف",
  visitor: "زائر",
};

const kindClasses: Record<GatePersonKind, string> = {
  resident: "bg-emerald-50 text-emerald-800 border-emerald-200",
  employee: "bg-sky-50 text-sky-800 border-sky-200",
  visitor: "bg-amber-50 text-amber-800 border-amber-200",
};

const OTHER_OPTION = "__other__";

// الوظائف المتاحة في البوابة. أول خيارين أسماء جاهزة تُملأ تلقائيًا في خانة الاسم.
const jobOptions = [
  "ابونا/ يسطس ناصف",
  "المستشار/سامى ناشد",
  "دكتور",
  "مدير معالجين",
  "معالج",
  "مشرف",
  "موظف",
  "عامل",
  "مدير المركز",
  "مدير البيت",
  "رئيس مجلس الإدارة",
  "خدام",
  "محاسب",
  "اخصائى اجتماعى / اخصائية اجتماعية",
  "نزيل",
  "اهل النزيل",
  "مهندس",
  "فنى",
  "شيف",
  "مساعد شيف",
  "كهريائى",
  "سائق",
] as const;

const readyJobNames = new Set(["ابونا/ يسطس ناصف", "المستشار/سامى ناشد"]);

const carTypeOptions = [
  "سيارة ملاكى",
  "سيارة اجرة",
  "باص",
  "مكروباص",
  "دراجة بخارية",
  "جرار",
] as const;

function splitOption(value: string, options: readonly string[]) {
  const trimmed = value.trim();
  if (!trimmed) return { selection: "", custom: "" };
  if (options.includes(trimmed)) return { selection: trimmed, custom: "" };
  return { selection: OTHER_OPTION, custom: trimmed };
}

function resolveOption(selection: string, custom: string) {
  return selection === OTHER_OPTION ? custom.trim() : selection;
}

const dateTimeFormatter = new Intl.DateTimeFormat("ar-EG", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Cairo",
});

const dateFormatter = new Intl.DateTimeFormat("ar-EG", {
  dateStyle: "medium",
  timeZone: "Africa/Cairo",
});

function formatDateTime(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  return dateTimeFormatter.format(date);
}

function formatDateOnly(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  return dateFormatter.format(date);
}

function toDateInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function localDateInputToExpiry(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day, 23, 59, 59, 999);
  return Number.isFinite(date.getTime()) ? date : null;
}

function durationLabel(entryAt: string, exitAt: string | null) {
  if (!exitAt) return "داخل الآن";
  const minutes = Math.max(
    0,
    Math.floor((Date.parse(exitAt) - Date.parse(entryAt)) / 60_000),
  );
  const hours = Math.floor(minutes / 60);
  return `${hours} س ${minutes % 60} د`;
}

function toLocalInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function nowLocalInput() {
  const date = new Date();
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function makeLocalId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `gate-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function personKey(person: GatePersonOption) {
  return `${person.kind}:${person.id}`;
}

export default function GatePanel({
  bundle,
  persistent,
  canManage,
  isAdmin,
}: Props) {
  const [visits, setVisits] = useState(bundle.visits);
  const [visitors, setVisitors] = useState(bundle.visitors);
  const [personQuery, setPersonQuery] = useState("");
  const [selectedPerson, setSelectedPerson] =
    useState<GatePersonOption | null>(null);
  const [addingVisitor, setAddingVisitor] = useState(false);
  const [visitorName, setVisitorName] = useState("");
  const [nationalId, setNationalId] = useState("");
  const [phone, setPhone] = useState("");
  const [jobSelection, setJobSelection] = useState("");
  const [jobCustom, setJobCustom] = useState("");
  const [carNumber, setCarNumber] = useState("");
  const [carTypeSelection, setCarTypeSelection] = useState("");
  const [carTypeCustom, setCarTypeCustom] = useState("");
  const [entryAt, setEntryAt] = useState(nowLocalInput);
  const [exitAt, setExitAt] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [messageIsError, setMessageIsError] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [historyKind, setHistoryKind] = useState<"all" | GatePersonKind>("all");
  const [historyJob, setHistoryJob] = useState("all");
  const [historyFrom, setHistoryFrom] = useState("");
  const [historyTo, setHistoryTo] = useState("");
  const [editingVisit, setEditingVisit] = useState<GateVisit | null>(null);
  const [editEntryAt, setEditEntryAt] = useState("");
  const [editExitAt, setEditExitAt] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editJobSelection, setEditJobSelection] = useState("");
  const [editJobCustom, setEditJobCustom] = useState("");
  const [editCarNumber, setEditCarNumber] = useState("");
  const [editCarTypeSelection, setEditCarTypeSelection] = useState("");
  const [editCarTypeCustom, setEditCarTypeCustom] = useState("");
  const [editPhotoIds, setEditPhotoIds] = useState<string[]>([]);

  const [pendingPhotos, setPendingPhotos] = useState<GatePhoto[]>(
    bundle.pendingPhotos ?? [],
  );
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<string[]>([]);
  const [defaultRetentionDays, setDefaultRetentionDays] = useState(
    bundle.defaultPhotoRetentionDays ?? 10,
  );
  const [loadingPending, setLoadingPending] = useState(false);
  const [pendingError, setPendingError] = useState("");
  const [photoDeletingId, setPhotoDeletingId] = useState("");
  const [viewingPhoto, setViewingPhoto] = useState<ViewingGatePhoto | null>(
    null,
  );
  const [viewingPhotoExpiry, setViewingPhotoExpiry] = useState("");
  const [photoActionSaving, setPhotoActionSaving] = useState(false);
  const [photoActionMessage, setPhotoActionMessage] = useState("");
  const [photoActionError, setPhotoActionError] = useState("");
  const [qrOpen, setQrOpen] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [qrError, setQrError] = useState("");
  const [cameraUrl, setCameraUrl] = useState("/gate-camera");
  const [retentionDraft, setRetentionDraft] = useState(
    String(bundle.defaultPhotoRetentionDays ?? 10),
  );
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const hiddenPendingIdsRef = useRef<Set<string>>(new Set());

  const refreshPendingPhotos = useCallback(
    async (showErrors = false) => {
      if (!persistent) return;
      if (showErrors) setLoadingPending(true);
      try {
        const response = await fetch("/api/gate-photos/pending", {
          cache: "no-store",
        });
        if (response.status === 401) {
          if (showErrors) {
            setPendingError("انتهت جلسة الدخول. سجّل الدخول مرة أخرى.");
          }
          return;
        }
        const payload = (await response.json().catch(() => null)) as {
          ok?: boolean;
          pending?: GatePhoto[];
          defaultPhotoRetentionDays?: number;
          error?: string;
        } | null;
        if (!response.ok || !payload?.ok) {
          if (showErrors) {
            setPendingError(
              payload?.error ?? "تعذر تحميل صور البوابة المعلقة.",
            );
          }
          return;
        }
        const next = (Array.isArray(payload.pending) ? payload.pending : [])
          .filter((photo) => !hiddenPendingIdsRef.current.has(photo.id));
        setPendingPhotos((current) =>
          JSON.stringify(current) === JSON.stringify(next) ? current : next,
        );
        setSelectedPhotoIds((current) => {
          const valid = current.filter((id) =>
            next.some((photo) => photo.id === id),
          );
          return valid.length === current.length ? current : valid;
        });
        setEditPhotoIds((current) => {
          const valid = current.filter((id) =>
            next.some((photo) => photo.id === id),
          );
          return valid.length === current.length ? current : valid;
        });
        if (typeof payload.defaultPhotoRetentionDays === "number") {
          setDefaultRetentionDays((current) =>
            current === payload.defaultPhotoRetentionDays
              ? current
              : payload.defaultPhotoRetentionDays!,
          );
        }
        if (showErrors) setPendingError("");
      } catch {
        if (showErrors) {
          setPendingError("تعذر الاتصال بالخادم لتحديث الصور.");
        }
      } finally {
        if (showErrors) setLoadingPending(false);
      }
    },
    [persistent],
  );

  useEffect(() => {
    if (!persistent) return;
    const kickoff = window.setTimeout(() => {
      void refreshPendingPhotos(false);
    }, 0);
    const timer = window.setInterval(() => {
      void refreshPendingPhotos(false);
    }, 2000);
    return () => {
      window.clearTimeout(kickoff);
      window.clearInterval(timer);
    };
  }, [persistent, refreshPendingPhotos]);

  function openQrModal() {
    setCameraUrl(`${window.location.origin}/gate-camera`);
    setQrDataUrl("");
    setQrError("");
    setQrOpen(true);
  }

  useEffect(() => {
    if (!qrOpen) return;
    let cancelled = false;
    const url = `${window.location.origin}/gate-camera`;
    QRCode.toDataURL(url, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#071510", light: "#ffffff" },
    })
      .then((dataUrl) => {
        if (cancelled) return;
        setQrDataUrl(dataUrl);
        setQrError("");
      })
      .catch(() => {
        if (cancelled) return;
        setQrError(
          "تعذر إنشاء رمز QR. افتح الرابط المكتوب أدناه على الموبايل.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [qrOpen]);

  const visitorOptions = useMemo<GatePersonOption[]>(
    () =>
      visitors.map((visitor) => ({
        kind: "visitor",
        id: visitor.id,
        name: visitor.name,
        nationalId: visitor.nationalId,
        jobTitle: visitor.jobTitle,
        carNumber: visitor.carNumber,
        carType: visitor.carType,
        meta: visitor.phone
          ? `زائر · ${visitor.phone}`
          : `زائر · ${visitor.visitCount} زيارة`,
      })),
    [visitors],
  );

  const allPeople = useMemo(
    () => [...bundle.residents, ...bundle.employees, ...visitorOptions],
    [bundle.employees, bundle.residents, visitorOptions],
  );

  const filteredPeople = useMemo(() => {
    const query = normalizeArabicName(personQuery);
    if (!query) return allPeople.slice(0, 10);
    return allPeople
      .filter((person) =>
        normalizeArabicName(
          [
            person.name,
            person.nationalId,
            person.jobTitle ?? "",
            person.carNumber ?? "",
            person.carType ?? "",
            person.meta,
          ].join(" "),
        ).includes(query),
      )
      .slice(0, 10);
  }, [allPeople, personQuery]);

  const openVisits = useMemo(
    () => visits.filter((visit) => !visit.exitAt),
    [visits],
  );

  const todayKey = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
  }, []);

  function isToday(value: string) {
    const date = new Date(value);
    return (
      Number.isFinite(date.getTime()) &&
      `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}` === todayKey
    );
  }

  const todayEntries = visits.filter((visit) => isToday(visit.entryAt)).length;
  const todayExits = visits.filter(
    (visit) => visit.exitAt && isToday(visit.exitAt),
  ).length;

  const [sortPrefs] = useSortPreferences();
  const historyRows = useMemo(() => {
    const query = normalizeArabicName(historySearch);
    const filtered = visits.filter((visit) => {
      const entryDate = visit.entryAt.slice(0, 10);
      if (historyKind !== "all" && visit.personKind !== historyKind) return false;
      if (historyJob !== "all" && visit.jobTitle !== historyJob) return false;
      if (historyFrom && entryDate < historyFrom) return false;
      if (historyTo && entryDate > historyTo) return false;
      if (
        query &&
        !normalizeArabicName(
          [
            visit.personName,
            visit.nationalId,
            visit.jobTitle,
            visit.carNumber,
            visit.carType,
            visit.notes,
          ].join(" "),
        ).includes(query)
      ) {
        return false;
      }
      return true;
    });
    return sortByDateKey(
      filtered,
      sortPrefs.displayOrder,
      (visit) => visit.entryAt,
      (visit) => visit.id,
    );
  }, [historyFrom, historyJob, historyKind, historySearch, historyTo, visits, sortPrefs.displayOrder]);

  const historyJobOptions = useMemo(
    () =>
      [...new Set(visits.map((visit) => visit.jobTitle).filter(Boolean))].sort(
        (left, right) => left.localeCompare(right, "ar"),
      ),
    [visits],
  );

  function resetCheckInForm() {
    setSelectedPerson(null);
    setAddingVisitor(false);
    setPersonQuery("");
    setVisitorName("");
    setNationalId("");
    setPhone("");
    setJobSelection("");
    setJobCustom("");
    setCarNumber("");
    setCarTypeSelection("");
    setCarTypeCustom("");
    setEntryAt(nowLocalInput());
    setExitAt("");
    setNotes("");
    setSelectedPhotoIds([]);
  }

  function selectPerson(person: GatePersonOption) {
    setSelectedPerson(person);
    setAddingVisitor(false);
    setPersonQuery("");
    setVisitorName(person.name);
    setNationalId(person.nationalId);
    setPhone("");
    const job = splitOption(person.jobTitle ?? "", jobOptions);
    setJobSelection(job.selection);
    setJobCustom(job.custom);
    setCarNumber(person.carNumber ?? "");
    const carType = splitOption(person.carType ?? "", carTypeOptions);
    setCarTypeSelection(carType.selection);
    setCarTypeCustom(carType.custom);
  }

  function showMessage(text: string, isError = false) {
    setMessage(text);
    setMessageIsError(isError);
  }

  function togglePhotoSelection(id: string) {
    if (!canManage) return;
    setSelectedPhotoIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  }

  function toggleEditPhotoSelection(id: string) {
    if (!canManage) return;
    setEditPhotoIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  }

  function markPhotosAccepted(ids: string[]) {
    if (ids.length === 0) return;
    ids.forEach((id) => hiddenPendingIdsRef.current.add(id));
    setPendingPhotos((current) =>
      current.filter((photo) => !ids.includes(photo.id)),
    );
  }

  function openPhotoViewer(photo: GatePhoto, visitName?: string) {
    setViewingPhoto({ photo, visitName });
    setViewingPhotoExpiry(toDateInput(photo.expiresAt));
    setPhotoActionMessage("");
    setPhotoActionError("");
  }

  function replacePhotoInState(photo: GatePhoto) {
    setVisits((current) =>
      current.map((visit) =>
        visit.photos.some((item) => item.id === photo.id)
          ? {
              ...visit,
              photos: visit.photos.map((item) =>
                item.id === photo.id ? photo : item,
              ),
            }
          : visit,
      ),
    );
    setPendingPhotos((current) =>
      current.map((item) => (item.id === photo.id ? photo : item)),
    );
    setViewingPhoto((current) =>
      current && current.photo.id === photo.id
        ? { ...current, photo }
        : current,
    );
  }

  async function removePendingPhoto(photo: GatePhoto) {
    if (!canManage || photoDeletingId) return;
    if (!window.confirm("حذف هذه الصورة المعلقة نهائيًا؟")) return;
    setPhotoDeletingId(photo.id);
    setPendingError("");
    try {
      const result = await deletePendingGatePhotoAction({ id: photo.id });
      if (!result.ok) {
        setPendingError(result.error);
        return;
      }
      hiddenPendingIdsRef.current.add(photo.id);
      setPendingPhotos((current) =>
        current.filter((item) => item.id !== photo.id),
      );
      setSelectedPhotoIds((current) =>
        current.filter((id) => id !== photo.id),
      );
      setEditPhotoIds((current) => current.filter((id) => id !== photo.id));
      setViewingPhoto((current) =>
        current && current.photo.id === photo.id ? null : current,
      );
    } catch {
      setPendingError("تعذر حذف الصورة المعلقة. حاول مرة أخرى.");
    } finally {
      setPhotoDeletingId("");
    }
  }

  async function extendViewingPhoto(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin || !viewingPhoto || photoActionSaving) return;
    const expiresAt = localDateInputToExpiry(viewingPhotoExpiry);
    if (!expiresAt) {
      setPhotoActionError("اختر تاريخ انتهاء صحيحًا.");
      return;
    }
    setPhotoActionSaving(true);
    setPhotoActionMessage("");
    setPhotoActionError("");
    try {
      const result = await extendGatePhotoRetentionAction({
        id: viewingPhoto.photo.id,
        expiresAt: expiresAt.toISOString(),
      });
      if (!result.ok) {
        setPhotoActionError(result.error);
        return;
      }
      replacePhotoInState(result.photo);
      setViewingPhotoExpiry(toDateInput(result.photo.expiresAt));
      setPhotoActionMessage("تم تمديد مدة الاحتفاظ بالصورة بنجاح.");
    } catch {
      setPhotoActionError("تعذر تمديد مدة الاحتفاظ بالصورة. حاول مرة أخرى.");
    } finally {
      setPhotoActionSaving(false);
    }
  }

  async function saveRetentionSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin || settingsSaving) return;
    const days = Number(retentionDraft);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      setSettingsError(
        "مدة الاحتفاظ يجب أن تكون عدد أيام صحيحًا بين 1 و3650 يومًا.",
      );
      setSettingsMessage("");
      return;
    }
    setSettingsSaving(true);
    setSettingsMessage("");
    setSettingsError("");
    try {
      const result = await updateGatePhotoSettingsAction({
        defaultRetentionDays: days,
      });
      if (!result.ok) {
        setSettingsError(result.error);
        return;
      }
      setDefaultRetentionDays(result.defaultRetentionDays);
      setRetentionDraft(String(result.defaultRetentionDays));
      setSettingsMessage(
        "تم حفظ مدة الاحتفاظ الافتراضية للصور الجديدة. الصور الحالية تحتفظ بتاريخ انتهائها.",
      );
    } catch {
      setSettingsError("تعذر حفظ إعدادات الاحتفاظ. حاول مرة أخرى.");
    } finally {
      setSettingsSaving(false);
    }
  }

  function updateVisitorAfterVisit(visit: GateVisit) {
    if (visit.personKind !== "visitor" || !visit.personId) return;
    setVisitors((current) => {
      const existing = current.find((visitor) => visitor.id === visit.personId);
      if (!existing) {
        return [
          {
            id: visit.personId!,
            name: visit.personName,
            nationalId: visit.nationalId,
            phone: "",
            jobTitle: visit.jobTitle,
            carNumber: visit.carNumber,
            carType: visit.carType,
            notes: visit.notes,
            visitCount: 1,
            lastVisitAt: visit.entryAt,
          },
          ...current,
        ];
      }
      return current.map((visitor) =>
        visitor.id === visit.personId
          ? {
              ...visitor,
              jobTitle: visit.jobTitle || visitor.jobTitle,
              carNumber: visit.carNumber || visitor.carNumber,
              carType: visit.carType || visitor.carType,
              visitCount: visitor.visitCount + 1,
              lastVisitAt: visit.entryAt,
            }
          : visitor,
      );
    });
  }

  async function submitCheckIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || saving) return;
    if (!addingVisitor && !selectedPerson) {
      showMessage("اختر شخصًا من القائمة أو أضف زائرًا جديدًا.", true);
      return;
    }
    if (addingVisitor && !visitorName.trim()) {
      showMessage("أدخل اسم الزائر الجديد.", true);
      return;
    }
    if (jobSelection === OTHER_OPTION && !jobCustom.trim()) {
      showMessage("اكتب الوظيفة في الخانة المخصصة.", true);
      return;
    }
    if (carTypeSelection === OTHER_OPTION && !carTypeCustom.trim()) {
      showMessage("اكتب نوع السيارة في الخانة المخصصة.", true);
      return;
    }
    if (!entryAt) {
      showMessage("أدخل وقت الدخول.", true);
      return;
    }

    const entryIso = new Date(entryAt).toISOString();
    const exitIso = exitAt ? new Date(exitAt).toISOString() : "";
    const resolvedJobTitle = resolveOption(jobSelection, jobCustom);
    const resolvedCarType = resolveOption(carTypeSelection, carTypeCustom);
    if (exitIso && exitIso <= entryIso) {
      showMessage("وقت الخروج يجب أن يكون بعد وقت الدخول.", true);
      return;
    }

    setSaving(true);
    setMessage("");
    try {
      if (!persistent) {
        const visit: GateVisit = {
          id: makeLocalId(),
          personKind: addingVisitor ? "visitor" : selectedPerson!.kind,
          personId: addingVisitor ? makeLocalId() : selectedPerson!.id,
          personName: addingVisitor ? visitorName.trim() : selectedPerson!.name,
          nationalId: addingVisitor
            ? nationalId.trim()
            : selectedPerson!.nationalId,
          jobTitle: resolvedJobTitle,
          carNumber: carNumber.trim(),
          carType: resolvedCarType,
          entryAt: entryIso,
          exitAt: exitIso || null,
          notes: notes.trim(),
          createdAt: new Date().toISOString(),
          photos: [],
        };
        setVisits((current) => [visit, ...current]);
        updateVisitorAfterVisit(visit);
        showMessage("تم تسجيل الزيارة في العرض التجريبي.");
        resetCheckInForm();
        return;
      }

      const result = await createGateVisitAction(
        addingVisitor
          ? {
              personKind: "visitor",
              visitorName: visitorName.trim(),
              nationalId: nationalId.trim(),
              phone: phone.trim(),
              jobTitle: resolvedJobTitle,
              carNumber: carNumber.trim(),
              carType: resolvedCarType,
              entryAt: entryIso,
              exitAt: exitIso,
              notes: notes.trim(),
              photoIds: selectedPhotoIds,
            }
          : {
              personKind: selectedPerson!.kind,
              personId: selectedPerson!.id,
              jobTitle: resolvedJobTitle,
              carNumber: carNumber.trim(),
              carType: resolvedCarType,
              entryAt: entryIso,
              exitAt: exitIso,
              notes: notes.trim(),
              photoIds: selectedPhotoIds,
            },
      );
      if (!result.ok) {
        showMessage(result.error, true);
        return;
      }
      markPhotosAccepted(selectedPhotoIds);
      setVisits((current) => [result.visit, ...current]);
      updateVisitorAfterVisit(result.visit);
      showMessage(
        selectedPhotoIds.length > 0
          ? "تم تسجيل الدخول بنجاح وربط الصور المختارة بالزيارة."
          : "تم تسجيل الدخول بنجاح.",
      );
      resetCheckInForm();
    } catch {
      showMessage("تعذر تسجيل الزيارة. حاول مرة أخرى.", true);
    } finally {
      setSaving(false);
    }
  }

  async function recordExit(visit: GateVisit) {
    if (!canManage || saving) return;
    setSaving(true);
    setMessage("");
    try {
      if (!persistent) {
        const exitIso = new Date().toISOString();
        setVisits((current) =>
          current.map((item) =>
            item.id === visit.id ? { ...item, exitAt: exitIso } : item,
          ),
        );
        showMessage("تم تسجيل الخروج في العرض التجريبي.");
        return;
      }
      const result = await recordGateExitAction({ id: visit.id });
      if (!result.ok) {
        showMessage(result.error, true);
        return;
      }
      setVisits((current) =>
        current.map((item) =>
          item.id === result.visit.id ? result.visit : item,
        ),
      );
      showMessage("تم تسجيل الخروج بنجاح.");
    } catch {
      showMessage("تعذر تسجيل الخروج. حاول مرة أخرى.", true);
    } finally {
      setSaving(false);
    }
  }

  function beginEdit(visit: GateVisit) {
    setEditingVisit(visit);
    setEditEntryAt(toLocalInput(visit.entryAt));
    setEditExitAt(toLocalInput(visit.exitAt));
    setEditNotes(visit.notes);
    const job = splitOption(visit.jobTitle, jobOptions);
    setEditJobSelection(job.selection);
    setEditJobCustom(job.custom);
    setEditCarNumber(visit.carNumber);
    const carType = splitOption(visit.carType, carTypeOptions);
    setEditCarTypeSelection(carType.selection);
    setEditCarTypeCustom(carType.custom);
    setEditPhotoIds([]);
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || !editingVisit || saving) return;
    if (editJobSelection === OTHER_OPTION && !editJobCustom.trim()) {
      showMessage("اكتب الوظيفة في الخانة المخصصة.", true);
      return;
    }
    if (editCarTypeSelection === OTHER_OPTION && !editCarTypeCustom.trim()) {
      showMessage("اكتب نوع السيارة في الخانة المخصصة.", true);
      return;
    }
    const entryIso = new Date(editEntryAt).toISOString();
    const exitIso = editExitAt ? new Date(editExitAt).toISOString() : "";
    const resolvedJobTitle = resolveOption(editJobSelection, editJobCustom);
    const resolvedCarType = resolveOption(editCarTypeSelection, editCarTypeCustom);
    if (exitIso && exitIso <= entryIso) {
      showMessage("وقت الخروج يجب أن يكون بعد وقت الدخول.", true);
      return;
    }

    setSaving(true);
    setMessage("");
    try {
      if (!persistent) {
        setVisits((current) =>
          current.map((item) =>
            item.id === editingVisit.id
              ? {
                  ...item,
                  entryAt: entryIso,
                  exitAt: exitIso || null,
                  notes: editNotes.trim(),
                  jobTitle: resolvedJobTitle,
                  carNumber: editCarNumber.trim(),
                  carType: resolvedCarType,
                }
              : item,
          ),
        );
        setEditingVisit(null);
        showMessage("تم تعديل الزيارة في العرض التجريبي.");
        return;
      }
      const result = await updateGateVisitAction({
        id: editingVisit.id,
        entryAt: entryIso,
        exitAt: exitIso,
        notes: editNotes.trim(),
        jobTitle: resolvedJobTitle,
        carNumber: editCarNumber.trim(),
        carType: resolvedCarType,
        photoIds: editPhotoIds,
      });
      if (!result.ok) {
        showMessage(result.error, true);
        return;
      }
      markPhotosAccepted(editPhotoIds);
      setEditPhotoIds([]);
      setVisits((current) =>
        current.map((item) =>
          item.id === result.visit.id ? result.visit : item,
        ),
      );
      setEditingVisit(null);
      showMessage("تم تعديل الزيارة بنجاح.");
    } catch {
      showMessage("تعذر تعديل الزيارة. حاول مرة أخرى.", true);
    } finally {
      setSaving(false);
    }
  }

  async function deleteVisit(visit: GateVisit) {
    if (!canManage || saving) return;
    if (!window.confirm(`حذف زيارة ${visit.personName}؟`)) return;
    setSaving(true);
    setMessage("");
    try {
      if (!persistent) {
        setVisits((current) => current.filter((item) => item.id !== visit.id));
        showMessage("تم حذف الزيارة في العرض التجريبي.");
        return;
      }
      const result = await deleteGateVisitAction(visit.id);
      if (!result.ok) {
        showMessage(result.error, true);
        return;
      }
      setVisits((current) => current.filter((item) => item.id !== visit.id));
      showMessage("تم حذف الزيارة.");
    } catch {
      showMessage("تعذر حذف الزيارة. حاول مرة أخرى.", true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-5" dir="rtl">
      {!persistent && (
        <div
          className="gate-demo-note rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-medium text-amber-900"
          role="status"
        >
          هذه بيانات تجريبية؛ تسجيل الزيارات الفعلي يحتاج تشغيل وضع قاعدة
          البيانات الدائمة.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="الموجودون الآن" value={openVisits.length} tone="emerald" />
        <StatCard label="دخول اليوم" value={todayEntries} tone="sky" />
        <StatCard label="خروج اليوم" value={todayExits} tone="amber" />
        <StatCard label="ملفات الزوار" value={visitors.length} tone="slate" />
      </div>

      {persistent && (
        <div className="no-print rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h3 className="text-lg font-bold text-slate-900">
                كاميرا الموبايل — صور البوابة
              </h3>
              <p className="mt-1 text-sm leading-6 text-slate-500">
                امسح رمز QR من الموبايل والتقط صورة أو أكثر لكل شخص. تظهر الصور
                هنا تلقائيًا خلال ثوانٍ، ويمكنك اختيار صورة أو أكثر لربطها
                بالزيارة عند التسجيل.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <button
                type="button"
                onClick={openQrModal}
                className="rounded-xl bg-teal-700 px-3 py-2 text-sm font-bold text-white transition hover:bg-teal-800"
              >
                إظهار رمز QR
              </button>
              <button
                type="button"
                onClick={() => void refreshPendingPhotos(true)}
                disabled={loadingPending}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
              >
                {loadingPending ? "جارٍ التحديث..." : "تحديث الصور"}
              </button>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-600">
            <span className="rounded-full border border-teal-200 bg-teal-50 px-3 py-1 text-teal-800">
              صور معلقة جاهزة: {pendingPhotos.length.toLocaleString("ar-EG")}
            </span>
            <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1">
              مدة الاحتفاظ الافتراضية:{" "}
              {defaultRetentionDays.toLocaleString("ar-EG")} يومًا من تاريخ
              الالتقاط
            </span>
            {selectedPhotoIds.length > 0 && (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-amber-900">
                محددة للربط: {selectedPhotoIds.length.toLocaleString("ar-EG")}
              </span>
            )}
          </div>
          {pendingError && (
            <p
              role="alert"
              className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800"
            >
              {pendingError}
            </p>
          )}
          {isAdmin && (
            <form
              onSubmit={saveRetentionSettings}
              className="mt-4 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-4"
            >
              <label className="flex flex-col gap-1.5 text-xs font-bold text-slate-600">
                مدة الاحتفاظ الافتراضية للصور (أيام)
                <input
                  type="number"
                  min={1}
                  max={3650}
                  step={1}
                  value={retentionDraft}
                  onChange={(event) => setRetentionDraft(event.target.value)}
                  className="w-32 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-800"
                />
              </label>
              <button
                type="submit"
                disabled={settingsSaving}
                className="rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-sm font-bold text-teal-900 transition hover:bg-teal-100 disabled:opacity-60"
              >
                {settingsSaving ? "جارٍ الحفظ..." : "حفظ المدة"}
              </button>
              <p className="w-full text-xs leading-5 text-slate-500">
                تُحسب المدة من تاريخ التقاط الصورة، وتنطبق على الصور الجديدة.
                لتمديد احتفاظ صورة محددة افتح الصورة من السجل أو القائمة
                المعلقة واختر تاريخ الانتهاء.
              </p>
              {settingsMessage && (
                <p
                  role="status"
                  className="w-full rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800"
                >
                  {settingsMessage}
                </p>
              )}
              {settingsError && (
                <p
                  role="alert"
                  className="w-full rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800"
                >
                  {settingsError}
                </p>
              )}
            </form>
          )}
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[1.15fr_0.85fr]">
        <form
          className="gate-check-in rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
          onSubmit={submitCheckIn}
        >
          <div className="flex flex-col gap-2 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-lg font-bold text-slate-900">
                تسجيل دخول جديد
              </h3>
              <p className="mt-1 text-sm text-slate-500">
                اختر نزيلًا أو موظفًا من الموجودين، أو أضف زائرًا جديدًا بملف
                دائم.
              </p>
            </div>
            <span
              className={`inline-flex w-fit rounded-full border px-3 py-1 text-xs font-bold ${
                canManage
                  ? "border-teal-200 bg-teal-50 text-teal-800"
                  : "border-slate-200 bg-slate-50 text-slate-600"
              }`}
            >
              {canManage ? "مسموح بالتسجيل" : "عرض فقط"}
            </span>
          </div>

          <div className="mt-5 space-y-4">
            <div className="relative">
              <label className="mb-1.5 block text-sm font-bold text-slate-700">
                البحث عن شخص
              </label>
              <input
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-teal-600 focus:ring-2 focus:ring-teal-100 disabled:bg-slate-100"
                type="search"
                placeholder="اكتب الاسم أو الرقم القومي أو رقم الملف..."
                value={personQuery}
                onChange={(event) => setPersonQuery(event.target.value)}
                disabled={!canManage || addingVisitor}
              />
              {selectedPerson && (
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-2">
                  <span className="text-sm font-bold text-teal-900">
                    {selectedPerson.name}
                  </span>
                  <span className="text-xs text-teal-700">
                    {selectedPerson.meta}
                  </span>
                  <button
                    className="ms-auto text-xs font-bold text-teal-800 underline"
                    type="button"
                    onClick={resetCheckInForm}
                    disabled={!canManage}
                  >
                    تغيير
                  </button>
                </div>
              )}
              {!selectedPerson && !addingVisitor && personQuery && (
                <div className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
                  {filteredPeople.map((person) => (
                    <button
                      className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-right transition hover:bg-slate-50"
                      key={personKey(person)}
                      type="button"
                      onClick={() => selectPerson(person)}
                    >
                      <span>
                        <span className="block text-sm font-bold text-slate-800">
                          {person.name}
                        </span>
                        <span className="block text-xs text-slate-500">
                          {person.meta}
                        </span>
                      </span>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold ${kindClasses[person.kind]}`}
                      >
                        {kindLabels[person.kind]}
                      </span>
                    </button>
                  ))}
                  {filteredPeople.length === 0 && (
                    <p className="px-3 py-3 text-sm text-slate-500">
                      لا توجد نتائج مطابقة. يمكنك إضافة زائر جديد.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                className={`rounded-xl border px-3 py-2 text-sm font-bold transition ${
                  addingVisitor
                    ? "border-amber-300 bg-amber-50 text-amber-900"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
                type="button"
                onClick={() => {
                  setAddingVisitor(true);
                  setSelectedPerson(null);
                  setPersonQuery("");
                  setVisitorName("");
                  setNationalId("");
                  setPhone("");
                  setJobSelection("");
                  setJobCustom("");
                  setCarNumber("");
                  setCarTypeSelection("");
                  setCarTypeCustom("");
                  setEntryAt(nowLocalInput());
                }}
                disabled={!canManage}
              >
                + زائر جديد
              </button>
              {allPeople.length === 0 && (
                <span className="self-center text-xs text-slate-500">
                  لا توجد أسماء مسجلة بعد؛ ابدأ بإضافة زائر جديد.
                </span>
              )}
            </div>

            {addingVisitor && (
              <div className="grid gap-3 rounded-xl border border-amber-200 bg-amber-50/50 p-4 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
                  اسم الزائر *
                  <input
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                    value={visitorName}
                    onChange={(event) => setVisitorName(event.target.value)}
                    placeholder="الاسم بالكامل"
                    disabled={!canManage}
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
                  الرقم القومي
                  <input
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                    value={nationalId}
                    onChange={(event) => setNationalId(event.target.value)}
                    placeholder="14 رقمًا"
                    inputMode="numeric"
                    disabled={!canManage}
                  />
                </label>
                <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
                  رقم الهاتف
                  <input
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="اختياري"
                    disabled={!canManage}
                  />
                </label>
                <p className="self-end rounded-lg bg-white/70 px-3 py-2 text-xs leading-5 text-slate-600">
                  يُحفظ ملف الزائر تلقائيًا، وعند زيارته التالية ابحث عنه بالاسم
                  أو الرقم القومي.
                </p>
              </div>
            )}

            <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
                الوظيفة / الصفة
                <SearchableSelect
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                  value={jobSelection}
                  onChange={(event) => {
                    const value = event.target.value;
                    setJobSelection(value);
                    if (addingVisitor && readyJobNames.has(value)) {
                      setVisitorName(value);
                    }
                  }}
                  disabled={!canManage}
                >
                  <option value="">اختر الوظيفة</option>
                  {jobOptions.map((job) => (
                    <option key={job} value={job}>
                      {job}
                    </option>
                  ))}
                  <option value={OTHER_OPTION}>أخرى (اكتبها)</option>
                </SearchableSelect>
                {jobSelection === OTHER_OPTION && (
                  <input
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                    value={jobCustom}
                    onChange={(event) => setJobCustom(event.target.value)}
                    placeholder="اكتب الوظيفة"
                    disabled={!canManage}
                  />
                )}
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
                رقم السيارة
                <input
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                  value={carNumber}
                  onChange={(event) => setCarNumber(event.target.value)}
                  placeholder="مثال: 1234 / أ ب ج"
                  disabled={!canManage}
                />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
                نوع السيارة
                <SearchableSelect
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                  value={carTypeSelection}
                  onChange={(event) => setCarTypeSelection(event.target.value)}
                  disabled={!canManage}
                >
                  <option value="">بدون سيارة</option>
                  {carTypeOptions.map((carType) => (
                    <option key={carType} value={carType}>
                      {carType}
                    </option>
                  ))}
                  <option value={OTHER_OPTION}>أخرى (اكتبها)</option>
                </SearchableSelect>
                {carTypeSelection === OTHER_OPTION && (
                  <input
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                    value={carTypeCustom}
                    onChange={(event) => setCarTypeCustom(event.target.value)}
                    placeholder="اكتب نوع السيارة"
                    disabled={!canManage}
                  />
                )}
              </label>
              <p className="self-end rounded-lg bg-white/70 px-3 py-2 text-xs leading-5 text-slate-600">
                اختيار «ابونا/ يسطس ناصف» أو «المستشار/سامى ناشد» يملأ خانة
                الاسم تلقائيًا. يمكن البحث لاحقًا بالوظيفة أو رقم السيارة.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
                وقت الدخول *
                <input
                  className="rounded-lg border border-slate-300 px-3 py-2.5"
                  type="datetime-local"
                  value={entryAt}
                  onChange={(event) => setEntryAt(event.target.value)}
                  disabled={!canManage}
                />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
                وقت الخروج (اختياري)
                <input
                  className="rounded-lg border border-slate-300 px-3 py-2.5"
                  type="datetime-local"
                  value={exitAt}
                  onChange={(event) => setExitAt(event.target.value)}
                  disabled={!canManage}
                />
              </label>
            </div>

            <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
              ملاحظات
              <textarea
                className="min-h-20 rounded-lg border border-slate-300 px-3 py-2.5"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="سبب الزيارة أو أي ملاحظات..."
                disabled={!canManage}
              />
            </label>

            {persistent && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-800">
                      صور جاهزة من كاميرا الموبايل (
                      {pendingPhotos.length.toLocaleString("ar-EG")})
                    </p>
                    <p className="mt-0.5 text-xs leading-5 text-slate-500">
                      اختر صورة أو أكثر لربطها بهذه الزيارة. الصور غير المختارة
                      تبقى معلقة للشخص التالي.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openQrModal}
                    className="rounded-lg border border-teal-200 bg-white px-2.5 py-1.5 text-xs font-bold text-teal-800 transition hover:bg-teal-50"
                  >
                    فتح QR الكاميرا
                  </button>
                </div>
                {pendingPhotos.length === 0 ? (
                  <p className="mt-3 rounded-lg border border-dashed border-slate-300 bg-white p-3 text-center text-xs text-slate-500">
                    لا توجد صور معلقة الآن. افتح رمز QR على الموبايل والتقط صورة
                    لتظهر هنا تلقائيًا.
                  </p>
                ) : (
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {pendingPhotos.map((photo) => {
                      const selected = selectedPhotoIds.includes(photo.id);
                      return (
                        <div
                          key={photo.id}
                          className={`overflow-hidden rounded-xl border-2 bg-white ${
                            selected
                              ? "border-teal-600 ring-2 ring-teal-100"
                              : "border-slate-200"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => togglePhotoSelection(photo.id)}
                            disabled={!canManage}
                            aria-pressed={selected}
                            className="block w-full text-right disabled:cursor-not-allowed"
                            title={
                              canManage
                                ? selected
                                  ? "إلغاء تحديد الصورة"
                                  : "تحديد الصورة للربط بالزيارة"
                                : "عرض فقط"
                            }
                          >
                            <GatePhotoImage
                              photo={photo}
                              alt={`صورة معلقة ${formatDateTime(photo.capturedAt)}`}
                              className="aspect-[4/3] w-full object-cover"
                            />
                            <span className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] font-bold text-slate-700">
                              <span
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] ${
                                  selected
                                    ? "border-teal-700 bg-teal-700 text-white"
                                    : "border-slate-300 bg-white text-transparent"
                                }`}
                              >
                                ✓
                              </span>
                              <span className="min-w-0 truncate">
                                {formatDateTime(photo.capturedAt)}
                              </span>
                            </span>
                          </button>
                          <div className="flex items-center justify-between gap-1 border-t border-slate-100 px-2 py-1 text-[10px] text-slate-500">
                            <span>تنتهي {formatDateOnly(photo.expiresAt)}</span>
                            <span className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openPhotoViewer(photo)}
                                className="font-bold text-teal-700"
                              >
                                عرض
                              </button>
                              {canManage && (
                                <button
                                  type="button"
                                  onClick={() => void removePendingPhoto(photo)}
                                  disabled={photoDeletingId === photo.id}
                                  className="font-bold text-rose-700 disabled:opacity-50"
                                >
                                  {photoDeletingId === photo.id
                                    ? "جارٍ الحذف..."
                                    : "حذف"}
                                </button>
                              )}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                <p className="mt-2 text-[11px] text-slate-500">
                  مدة الاحتفاظ: {defaultRetentionDays.toLocaleString("ar-EG")}{" "}
                  يومًا من تاريخ الالتقاط.
                </p>
              </div>
            )}

            <button
              className="min-h-12 w-full rounded-xl bg-teal-700 px-5 py-3 text-base font-bold text-white shadow-sm transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
              type="submit"
              disabled={!canManage || saving}
            >
              {saving ? "جارٍ التسجيل..." : "تسجيل الدخول"}
            </button>

            {message && (
              <p
                className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                  messageIsError
                    ? "bg-rose-50 text-rose-800"
                    : "bg-emerald-50 text-emerald-800"
                }`}
                role={messageIsError ? "alert" : "status"}
              >
                {message}
              </p>
            )}
          </div>
        </form>

        <div className="gate-open-visits rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-lg font-bold text-slate-900">
                الموجودون الآن
              </h3>
              <p className="mt-1 text-sm text-slate-500">
                زيارات لم يُسجَّل خروجها بعد.
              </p>
            </div>
            <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
              {openVisits.length}
            </span>
          </div>

          <div className="mt-4 space-y-2.5">
            {openVisits.map((visit) => (
              <div
                className="rounded-xl border border-slate-200 bg-slate-50/70 p-3"
                key={visit.id}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900">
                      {visit.personName}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {kindLabels[visit.personKind]} · دخل{" "}
                      {formatDateTime(visit.entryAt)}
                    </p>
                  </div>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${kindClasses[visit.personKind]}`}
                  >
                    {kindLabels[visit.personKind]}
                  </span>
                </div>
                {canManage && (
                  <button
                    className="mt-2 w-full rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900 transition hover:bg-amber-100 disabled:opacity-60"
                    type="button"
                    onClick={() => void recordExit(visit)}
                    disabled={saving}
                  >
                    تسجيل الخروج
                  </button>
                )}
              </div>
            ))}
            {openVisits.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
                لا يوجد أحد داخل المركز الآن.
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-bold text-slate-900">سجل الزيارات</h3>
              <p className="mt-1 text-sm text-slate-500">
                كل عمليات الدخول والخروج مع إمكانية البحث والتصفية والطباعة.
              </p>
            </div>
            <button
              className="gate-report-actions rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-sm font-bold text-teal-900 transition hover:bg-teal-100"
              type="button"
              onClick={() => printCurrentView({ orientation: "landscape" })}
            >
              طباعة التقرير
            </button>
          </div>
          <p className="hidden text-sm font-semibold text-slate-700 print:block">
            إجمالي الزيارات المطابقة: {historyRows.length.toLocaleString("ar-EG")}
            {historyFrom ? ` — من ${historyFrom}` : ""}
            {historyTo ? ` — إلى ${historyTo}` : ""}
            {historyKind !== "all" ? ` — النوع: ${kindLabels[historyKind]}` : ""}
            {historyJob !== "all" ? ` — الوظيفة: ${historyJob}` : ""}
            {historySearch.trim() ? ` — البحث: ${historySearch.trim()}` : ""}
          </p>
          <div className="gate-report-filters grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <input
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              type="search"
              placeholder="بحث بالاسم أو الوظيفة أو رقم السيارة..."
              value={historySearch}
              onChange={(event) => setHistorySearch(event.target.value)}
            />
            <SearchableSelect
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              value={historyKind}
              onChange={(event) =>
                setHistoryKind(event.target.value as "all" | GatePersonKind)
              }
            >
              <option value="all">كل الأنواع</option>
              <option value="resident">النزلاء</option>
              <option value="employee">الموظفون</option>
              <option value="visitor">الزوار</option>
            </SearchableSelect>
            <SearchableSelect
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              value={historyJob}
              onChange={(event) => setHistoryJob(event.target.value)}
            >
              <option value="all">كل الوظائف</option>
              {historyJobOptions.map((job) => (
                <option key={job} value={job}>
                  {job}
                </option>
              ))}
            </SearchableSelect>
            <input
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              type="date"
              value={historyFrom}
              onChange={(event) => setHistoryFrom(event.target.value)}
              aria-label="من تاريخ"
            />
            <input
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
              type="date"
              value={historyTo}
              onChange={(event) => setHistoryTo(event.target.value)}
              aria-label="إلى تاريخ"
            />
          </div>
        </div>

        <div className="table-scroll gate-report-table-wrap">
          <table className="gate-report-table w-full text-right text-sm">
            <thead>
              <tr>
                <th className="px-4 py-3">الشخص</th>
                <th className="px-4 py-3">النوع</th>
                <th className="px-4 py-3">الرقم القومي</th>
                <th className="px-4 py-3">الوظيفة</th>
                <th className="px-4 py-3">رقم السيارة</th>
                <th className="px-4 py-3">نوع السيارة</th>
                <th className="px-4 py-3">الدخول</th>
                <th className="px-4 py-3">الخروج</th>
                <th className="px-4 py-3">المدة</th>
                <th className="px-4 py-3">الصور</th>
                <th className="px-4 py-3">ملاحظات</th>
                {canManage && <th className="gate-report-actions-col px-4 py-3">الإجراءات</th>}
              </tr>
            </thead>
            <tbody data-print-chronological="true">
              {historyRows.map((visit) => (
                <tr key={visit.id}>
                  <td data-label="الشخص" className="px-4 py-3 font-semibold text-slate-800">
                    {visit.personName}
                  </td>
                  <td data-label="النوع" className="px-4 py-3">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${kindClasses[visit.personKind]}`}
                    >
                      {kindLabels[visit.personKind]}
                    </span>
                  </td>
                  <td data-label="الرقم القومي" className="px-4 py-3 text-slate-600">
                    {visit.nationalId || "—"}
                  </td>
                  <td data-label="الوظيفة" className="px-4 py-3 text-slate-600">
                    {visit.jobTitle || "—"}
                  </td>
                  <td data-label="رقم السيارة" className="px-4 py-3 text-slate-600">
                    {visit.carNumber || "—"}
                  </td>
                  <td data-label="نوع السيارة" className="px-4 py-3 text-slate-600">
                    {visit.carType || "—"}
                  </td>
                  <td data-label="الدخول" className="px-4 py-3">{formatDateTime(visit.entryAt)}</td>
                  <td data-label="الخروج" className="px-4 py-3">{formatDateTime(visit.exitAt)}</td>
                  <td data-label="المدة" className="px-4 py-3">
                    {durationLabel(visit.entryAt, visit.exitAt)}
                  </td>
                  <td data-label="الصور" className="px-4 py-3">
                    {visit.photos.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {visit.photos.map((photo) => (
                          <span
                            key={photo.id}
                            role="button"
                            tabIndex={0}
                            onClick={() =>
                              openPhotoViewer(photo, visit.personName)
                            }
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                openPhotoViewer(photo, visit.personName);
                              }
                            }}
                            className="gate-photo-thumb inline-block cursor-pointer overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
                            title="عرض الصورة"
                          >
                            <GatePhotoImage
                              photo={photo}
                              alt={`صورة ${visit.personName}`}
                              className="h-10 w-10 object-cover"
                              loading="eager"
                            />
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td data-label="ملاحظات" className="max-w-56 truncate px-4 py-3 text-slate-600">
                    {visit.notes || "—"}
                  </td>
                  {canManage && (
                    <td data-label="الإجراءات" className="gate-report-actions-col px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          className="table-action"
                          type="button"
                          onClick={() => beginEdit(visit)}
                          disabled={saving}
                        >
                          تعديل
                        </button>
                        {!visit.exitAt && (
                          <button
                            className="table-action"
                            type="button"
                            onClick={() => void recordExit(visit)}
                            disabled={saving}
                          >
                            خروج
                          </button>
                        )}
                        <button
                          className="table-action danger"
                          type="button"
                          onClick={() => void deleteVisit(visit)}
                          disabled={saving}
                        >
                          حذف
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
              {historyRows.length === 0 && (
                <tr>
                  <td
                    className="px-4 py-8 text-center text-slate-500"
                    colSpan={canManage ? 12 : 11}
                  >
                    لا توجد زيارات مطابقة.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editingVisit && canManage && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setEditingVisit(null);
          }}
        >
          <form
            className="max-h-[92vh] w-full max-w-lg overflow-auto rounded-2xl bg-white p-5 shadow-2xl"
            onSubmit={saveEdit}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold text-slate-900">
                تعديل زيارة {editingVisit.personName}
              </h3>
              <button
                className="rounded-lg px-2 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100"
                type="button"
                onClick={() => setEditingVisit(null)}
              >
                إغلاق
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
                وقت الدخول
                <input
                  className="rounded-lg border border-slate-300 px-3 py-2.5"
                  type="datetime-local"
                  value={editEntryAt}
                  onChange={(event) => setEditEntryAt(event.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
                وقت الخروج
                <input
                  className="rounded-lg border border-slate-300 px-3 py-2.5"
                  type="datetime-local"
                  value={editExitAt}
                  onChange={(event) => setEditExitAt(event.target.value)}
                />
              </label>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
                الوظيفة / الصفة
                <SearchableSelect
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                  value={editJobSelection}
                  onChange={(event) => setEditJobSelection(event.target.value)}
                >
                  <option value="">اختر الوظيفة</option>
                  {jobOptions.map((job) => (
                    <option key={job} value={job}>
                      {job}
                    </option>
                  ))}
                  <option value={OTHER_OPTION}>أخرى (اكتبها)</option>
                </SearchableSelect>
                {editJobSelection === OTHER_OPTION && (
                  <input
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                    value={editJobCustom}
                    onChange={(event) => setEditJobCustom(event.target.value)}
                    placeholder="اكتب الوظيفة"
                  />
                )}
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
                رقم السيارة
                <input
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                  value={editCarNumber}
                  onChange={(event) => setEditCarNumber(event.target.value)}
                  placeholder="مثال: 1234 / أ ب ج"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
                نوع السيارة
                <SearchableSelect
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                  value={editCarTypeSelection}
                  onChange={(event) =>
                    setEditCarTypeSelection(event.target.value)
                  }
                >
                  <option value="">بدون سيارة</option>
                  {carTypeOptions.map((carType) => (
                    <option key={carType} value={carType}>
                      {carType}
                    </option>
                  ))}
                  <option value={OTHER_OPTION}>أخرى (اكتبها)</option>
                </SearchableSelect>
                {editCarTypeSelection === OTHER_OPTION && (
                  <input
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2.5"
                    value={editCarTypeCustom}
                    onChange={(event) => setEditCarTypeCustom(event.target.value)}
                    placeholder="اكتب نوع السيارة"
                  />
                )}
              </label>
            </div>
            <label className="mt-3 flex flex-col gap-1.5 text-sm font-semibold text-slate-700">
              ملاحظات
              <textarea
                className="min-h-20 rounded-lg border border-slate-300 px-3 py-2.5"
                value={editNotes}
                onChange={(event) => setEditNotes(event.target.value)}
              />
            </label>
            {persistent && pendingPhotos.length > 0 && (
              <div className="mt-3">
                <p className="text-sm font-semibold text-slate-700">
                  إضافة صور معلقة إلى هذه الزيارة (اختياري)
                </p>
                <div className="mt-2 grid max-h-40 grid-cols-4 gap-2 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-2 sm:grid-cols-5">
                  {pendingPhotos.map((photo) => {
                    const selected = editPhotoIds.includes(photo.id);
                    return (
                      <button
                        key={photo.id}
                        type="button"
                        onClick={() => toggleEditPhotoSelection(photo.id)}
                        aria-pressed={selected}
                        title="تحديد الصورة للربط بالزيارة"
                        className={`relative overflow-hidden rounded-lg border-2 ${
                          selected ? "border-teal-600" : "border-transparent"
                        }`}
                      >
                        <GatePhotoImage
                          photo={photo}
                          alt={`صورة معلقة ${formatDateTime(photo.capturedAt)}`}
                          className="aspect-square w-full object-cover"
                        />
                        {selected && (
                          <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded bg-teal-700 text-[10px] font-black text-white">
                            ✓
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  الصور المحددة ستُربط بهذه الزيارة عند الحفظ.
                </p>
              </div>
            )}
            <div className="mt-4 flex gap-2">
              <button
                className="flex-1 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-teal-800 disabled:bg-slate-300"
                type="submit"
                disabled={saving}
              >
                {saving ? "جارٍ الحفظ..." : "حفظ التعديل"}
              </button>
              <button
                className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50"
                type="button"
                onClick={() => setEditingVisit(null)}
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}

      {qrOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setQrOpen(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white p-5 text-center shadow-2xl"
            dir="rtl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="text-right">
                <h3 className="text-lg font-bold text-slate-900">
                  كاميرا الموبايل لبوابة الدخول
                </h3>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  امسح الرمز بكاميرا الموبايل لفتح صفحة التصوير.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setQrOpen(false)}
                className="rounded-lg px-2 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100"
              >
                إغلاق
              </button>
            </div>
            {qrError ? (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800"
              >
                {qrError}
              </p>
            ) : qrDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qrDataUrl}
                alt="رمز QR لفتح كاميرا البوابة على الموبايل"
                className="mx-auto mt-4 h-64 w-64 rounded-xl border border-slate-200 bg-white p-2"
              />
            ) : (
              <p className="mt-6 text-sm font-semibold text-slate-500">
                جارٍ إنشاء رمز QR...
              </p>
            )}
            <p className="mt-3 break-all rounded-lg bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
              {cameraUrl || "/gate-camera"}
            </p>
            <p className="mt-2 text-xs leading-5 text-slate-500">
              سجّل الدخول على الموبايل بحساب موظف مسموح له بشاشة البوابة. يجب فتح
              الصفحة عبر HTTPS لتشغيل الكاميرا. يمكنك تصوير عدة أشخاص وعدة صور
              في نفس الجلسة، وستظهر الصور هنا تلقائيًا.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {cameraUrl && (
                <a
                  href={cameraUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-sm font-bold text-teal-900"
                >
                  فتح صفحة الكاميرا
                </a>
              )}
              <button
                type="button"
                onClick={() => setQrOpen(false)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold text-slate-700"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {viewingPhoto && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setViewingPhoto(null);
          }}
        >
          <div
            className="max-h-[92vh] w-full max-w-2xl overflow-auto rounded-2xl bg-white p-5 shadow-2xl"
            dir="rtl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  صورة البوابة
                  {viewingPhoto.visitName
                    ? ` — ${viewingPhoto.visitName}`
                    : ""}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  {!viewingPhoto.photo.visitId &&
                  !viewingPhoto.photo.linkedAt
                    ? "صورة معلقة غير مرتبطة بزيارة"
                    : viewingPhoto.visitName
                      ? `مرتبطة بزيارة ${viewingPhoto.visitName}`
                      : "مرتبطة بزيارة محذوفة"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingPhoto(null)}
                className="rounded-lg px-2 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100"
              >
                إغلاق
              </button>
            </div>

            <div className="mt-3 overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
              <GatePhotoImage
                photo={viewingPhoto.photo}
                alt="صورة البوابة"
                className="max-h-[58vh] w-full object-contain"
                loading="eager"
              />
            </div>

            <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
              <div className="rounded-lg bg-slate-50 px-3 py-2">
                <dt className="font-bold text-slate-500">تاريخ الالتقاط</dt>
                <dd className="mt-0.5 font-semibold text-slate-800">
                  {formatDateTime(viewingPhoto.photo.capturedAt)}
                </dd>
              </div>
              <div className="rounded-lg bg-slate-50 px-3 py-2">
                <dt className="font-bold text-slate-500">
                  انتهاء مدة الاحتفاظ
                </dt>
                <dd className="mt-0.5 font-semibold text-slate-800">
                  {formatDateTime(viewingPhoto.photo.expiresAt)}
                </dd>
              </div>
            </dl>

            {isAdmin && (
              <form
                onSubmit={extendViewingPhoto}
                className="mt-4 rounded-xl border border-teal-100 bg-teal-50/50 p-3"
              >
                <p className="text-sm font-bold text-teal-900">
                  تمديد مدة الاحتفاظ (للمسؤول)
                </p>
                <p className="mt-0.5 text-xs leading-5 text-slate-600">
                  تُحسب المدة من تاريخ التقاط الصورة. اختر تاريخًا لاحقًا لتاريخ
                  الانتهاء الحالي.
                </p>
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <label className="flex flex-col gap-1 text-xs font-bold text-slate-700">
                    تاريخ انتهاء الاحتفاظ
                    <input
                      type="date"
                      value={viewingPhotoExpiry}
                      min={toDateInput(new Date().toISOString())}
                      onChange={(event) =>
                        setViewingPhotoExpiry(event.target.value)
                      }
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={photoActionSaving}
                    className="rounded-xl bg-teal-700 px-3 py-2 text-sm font-bold text-white transition hover:bg-teal-800 disabled:opacity-60"
                  >
                    {photoActionSaving
                      ? "جارٍ التمديد..."
                      : "تمديد الاحتفاظ"}
                  </button>
                </div>
              </form>
            )}

            {photoActionMessage && (
              <p
                role="status"
                className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800"
              >
                {photoActionMessage}
              </p>
            )}
            {photoActionError && (
              <p
                role="alert"
                className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800"
              >
                {photoActionError}
              </p>
            )}

            {canManage &&
              !viewingPhoto.photo.visitId &&
              !viewingPhoto.photo.linkedAt && (
                <div className="mt-4 flex justify-end border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={() => void removePendingPhoto(viewingPhoto.photo)}
                    disabled={photoDeletingId === viewingPhoto.photo.id}
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-bold text-rose-800 transition hover:bg-rose-100 disabled:opacity-60"
                  >
                    {photoDeletingId === viewingPhoto.photo.id
                      ? "جارٍ الحذف..."
                      : "حذف الصورة المعلقة"}
                  </button>
                </div>
              )}
          </div>
        </div>
      )}
    </section>
  );
}

function GatePhotoImage({
  photo,
  alt,
  className,
  loading = "lazy",
}: {
  photo: GatePhoto;
  alt: string;
  className?: string;
  loading?: "lazy" | "eager";
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={photo.url}
      alt={alt}
      className={className}
      loading={loading}
      decoding="async"
    />
  );
}

function StatCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "emerald" | "sky" | "amber" | "slate";
}) {
  const toneClasses = {
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-900",
    sky: "border-sky-200 bg-sky-50 text-sky-900",
    amber: "border-amber-200 bg-amber-50 text-amber-900",
    slate: "border-slate-200 bg-slate-50 text-slate-800",
  }[tone];
  return (
    <div className={`rounded-2xl border p-4 shadow-sm ${toneClasses}`}>
      <p className="text-xs font-bold opacity-80">{label}</p>
      <p className="mt-1 text-2xl font-black">{value.toLocaleString("ar-EG")}</p>
    </div>
  );
}
