"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { printCurrentView } from "@/lib/print";
import {
  useSortPreferences,
  type SortDirection,
} from "@/lib/sort-preferences";
import {
  getThermalPrintServerSnapshot,
  readThermalPrintSettings,
  subscribeThermalPrintSettings,
  writeThermalPrintSettings,
  type ThermalFontSize,
  type ThermalPaperWidthMm,
  type ThermalPrintSettings,
} from "@/lib/thermal-print-settings";
import {
  DEFAULT_PRINT_SCALE,
  MAX_PRINT_SCALE,
  MIN_PRINT_SCALE,
  PRINT_SCALE_STEP,
  applyPrintScaleToBody,
  getPrintScaleServerSnapshot,
  readPrintScale,
  subscribePrintScale,
  writePrintScale,
} from "@/lib/print-scale";

type Orientation = "portrait" | "landscape";
type PrintSection = "both" | "summary" | "detail";

export default function PrintToolbar() {
  const [open, setOpen] = useState(false);
  const [showBrand, setShowBrand] = useState(true);
  const [showFilters, setShowFilters] = useState(false);
  const [showDemoNote, setShowDemoNote] = useState(false);
  const [orientation, setOrientation] = useState<Orientation>("portrait");
  const [printSection, setPrintSection] = useState<PrintSection>("both");
  const thermalSettings = useSyncExternalStore(
    subscribeThermalPrintSettings,
    readThermalPrintSettings,
    getThermalPrintServerSnapshot,
  );
  const printScale = useSyncExternalStore(
    subscribePrintScale,
    readPrintScale,
    getPrintScaleServerSnapshot,
  );
  const [sortPrefs, setSortPrefs] = useSortPreferences();

  function updateThermalSettings(patch: Partial<ThermalPrintSettings>) {
    writeThermalPrintSettings({ ...thermalSettings, ...patch });
  }

  useEffect(() => {
    applyPrintScaleToBody(printScale);
  }, [printScale]);

  useEffect(() => {
    document.body.classList.toggle("print-hide-brand", !showBrand);
    document.body.classList.toggle("print-show-filters", showFilters);
    document.body.classList.toggle("print-show-demo", showDemoNote);
    document.body.classList.toggle(
      "print-only-summary",
      printSection === "summary",
    );
    document.body.classList.toggle(
      "print-only-detail",
      printSection === "detail",
    );
  }, [showBrand, showFilters, showDemoNote, printSection]);

  useEffect(() => {
    let style = document.getElementById(
      "print-orientation-style",
    ) as HTMLStyleElement | null;
    if (!style) {
      style = document.createElement("style");
      style.id = "print-orientation-style";
      document.head.append(style);
    }
    style.textContent = `@media print { @page { size: A4 ${orientation}; margin: 8mm; } }`;
    document.body.dataset.printOrientation = orientation;
  }, [orientation]);

  useEffect(
    () => () => {
      document.body.classList.remove(
        "print-hide-brand",
        "print-show-filters",
        "print-show-demo",
        "print-only-summary",
        "print-only-detail",
      );
    },
    [],
  );

  return (
    <div className="print-toolbar no-print">
      <button
        className="primary-button"
        type="button"
        onClick={printCurrentView}
        title="طباعة الشاشة الحالية أو حفظها PDF"
      >

        طباعة الشاشة
      </button>
      <button
        className="secondary-button"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        إعدادات الطباعة والعرض
      </button>

      {open && (
        <div className="print-toolbar-menu" role="dialog" aria-label="إعدادات الطباعة والعرض">
          <p className="print-toolbar-title">تحكم في العرض والطباعة</p>
          <label className="print-toolbar-option">
            <input
              type="checkbox"
              checked={showBrand}
              onChange={(event) => setShowBrand(event.target.checked)}
            />
            إظهار الشعار واسم الكنيسة والمركز
          </label>
          <label className="print-toolbar-option">
            <input
              type="checkbox"
              checked={showFilters}
              onChange={(event) => setShowFilters(event.target.checked)}
            />
            إظهار عوامل التصفية في الورقة
          </label>
          <label className="print-toolbar-option">
            <input
              type="checkbox"
              checked={showDemoNote}
              onChange={(event) => setShowDemoNote(event.target.checked)}
            />
            إظهار ملاحظة البيانات التجريبية
          </label>
          <label className="print-toolbar-option print-toolbar-select">
            اتجاه الورقة
            <select
              value={orientation}
              onChange={(event) =>
                setOrientation(event.target.value as Orientation)
              }
            >
              <option value="portrait">طولي (Portrait)</option>
              <option value="landscape">عرضي (Landscape)</option>
            </select>
          </label>
          <label className="print-toolbar-option print-toolbar-select">
            محتوى الطباعة
            <select
              value={printSection}
              onChange={(event) =>
                setPrintSection(event.target.value as PrintSection)
              }
            >
              <option value="both">الملخص + التفاصيل</option>
              <option value="summary">الملخص فقط</option>
              <option value="detail">التفاصيل فقط</option>
            </select>
          </label>

          <div className="print-toolbar-section">
            <p className="print-toolbar-title">
              حجم خط الطباعة وعرض الأعمدة
            </p>
            <label className="print-toolbar-option print-toolbar-scale">
              <span>حجم المحتوى</span>
              <input
                type="range"
                min={Math.round(MIN_PRINT_SCALE * 100)}
                max={Math.round(MAX_PRINT_SCALE * 100)}
                step={Math.round(PRINT_SCALE_STEP * 100)}
                value={Math.round(printScale * 100)}
                onChange={(event) =>
                  writePrintScale(Number(event.target.value) / 100)
                }
                aria-label="حجم خط ومحتوى الطباعة"
              />
              <output>{Math.round(printScale * 100)}%</output>
            </label>
            <div className="print-toolbar-scale-actions">
              <button
                className="secondary-button"
                type="button"
                disabled={printScale <= MIN_PRINT_SCALE}
                onClick={() => writePrintScale(printScale - PRINT_SCALE_STEP)}
              >
                − تصغير الخط
              </button>
              <button
                className="secondary-button"
                type="button"
                onClick={() => writePrintScale(DEFAULT_PRINT_SCALE)}
              >
                الحجم الطبيعي
              </button>
              <button
                className="secondary-button"
                type="button"
                disabled={printScale >= MAX_PRINT_SCALE}
                onClick={() => writePrintScale(printScale + PRINT_SCALE_STEP)}
              >
                + تكبير الخط
              </button>
            </div>
            <div className="print-toolbar-scale-preview" aria-hidden="true">
              <span style={{ zoom: printScale }}>
                مثال: صنف — 250.00 ج.م
              </span>
            </div>
            <p className="print-toolbar-hint">
              لو تقرير طولي وبعض الأعمدة لا تظهر في الورقة، صغّر النسبة حتى
              تدخل كل الأعمدة في العرض. النسبة 100% هي الحجم الطبيعي، ويمكن
              التكبير لأكثر منها عند الطباعة على ورق أكبر. تُطبَّق النسبة على
              «طباعة الشاشة» وعلى الطباعة المباشرة Ctrl+P، ولا تؤثر على
              الإيصالات الحرارية لأن لها إعداد حجم مستقل.
            </p>
          </div>

          <div className="print-toolbar-section">
            <p className="print-toolbar-title">
              الطباعة الحرارية — Rongta RP350
            </p>
            <label className="print-toolbar-option print-toolbar-select">
              مقاس ورق الطابعة
              <select
                value={String(thermalSettings.paperWidthMm)}
                onChange={(event) =>
                  updateThermalSettings({
                    paperWidthMm: Number(
                      event.target.value,
                    ) as ThermalPaperWidthMm,
                  })
                }
              >
                <option value="80">80 مم (72.1 مم طباعة)</option>
                <option value="58">58 مم</option>
              </select>
            </label>
            <label className="print-toolbar-option print-toolbar-select">
              حجم خط الإيصال
              <select
                value={thermalSettings.fontSize}
                onChange={(event) =>
                  updateThermalSettings({
                    fontSize: event.target.value as ThermalFontSize,
                  })
                }
              >
                <option value="normal">عادي</option>
                <option value="large">كبير (موصى به)</option>
                <option value="xlarge">كبير جدًا</option>
              </select>
            </label>
            <label className="print-toolbar-option">
              <input
                type="checkbox"
                checked={thermalSettings.showLogo}
                onChange={(event) =>
                  updateThermalSettings({ showLogo: event.target.checked })
                }
              />
              إظهار الشعار في الإيصال الحراري
            </label>
            <p className="print-toolbar-hint">
              استخدم زر «طباعة حرارية» داخل الإيصال أو الفاتورة. في إعدادات
              طابعة Rongta اختار Paper Size «80 (72.1) × 3276 mm» أو
              «99999 mm» للورق المتصل واتجاه Portrait. وفي معاينة كروم اختار
              Margins «None» وScale «100%» وأوقف Headers and footers. مقاس
              72.1 × 210 مم يعمل أيضًا لكنه قد يستهلك ورقًا أطول. ولو الطباعة
              باهتة زوّد كثافة الطباعة (Darkness) في إعدادات الطابعة.
            </p>
          </div>

          <label className="print-toolbar-option print-toolbar-select">
            ترتيب العرض في الشاشات
            <select
              value={sortPrefs.displayOrder}
              onChange={(event) =>
                setSortPrefs({
                  ...sortPrefs,
                  displayOrder: event.target.value as SortDirection,
                })
              }
            >
              <option value="newest-first">من الأحدث إلى الأقدم</option>
              <option value="oldest-first">من الأقدم إلى الأحدث</option>
            </select>
          </label>
          <label className="print-toolbar-option print-toolbar-select">
            ترتيب الطباعة
            <select
              value={sortPrefs.printOrder}
              onChange={(event) =>
                setSortPrefs({
                  ...sortPrefs,
                  printOrder: event.target.value as SortDirection,
                })
              }
            >
              <option value="oldest-first">من الأقدم إلى الأحدث</option>
              <option value="newest-first">من الأحدث إلى الأقدم</option>
            </select>
          </label>
          <p className="print-toolbar-hint">
            تُطبق الإعدادات على زر «طباعة الشاشة» وعلى أزرار الطباعة داخل
            التقارير.
          </p>
        </div>
      )}
    </div>
  );
}
