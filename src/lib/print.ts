import {
  readThermalPrintSettings,
  thermalFontSizePx,
  thermalPrintableWidthMm,
  type ThermalFontSize,
  type ThermalPaperWidthMm,
} from "@/lib/thermal-print-settings";

export type PrintMode = "view" | "document" | "single" | "receipt";

export type PrintSection = "both" | "summary" | "detail";

export type PrintOptions = {
  section?: PrintSection;
  title?: string;
  orientation?: "portrait" | "landscape";
  /** عرض منطقة الطباعة الفعلي بالمليمتر بعد استبعاد هوامش الطابعة. */
  thermalWidthMm?: number;
  /** عرض بكرة ورق الطابعة الحرارية؛ 80 مم هي الافتراضية لـ Rongta RP350. */
  thermalPaperWidthMm?: ThermalPaperWidthMm;
  thermalFontSize?: ThermalFontSize;
  thermalShowLogo?: boolean;
};

let activePrintFrame: HTMLIFrameElement | null = null;
let activePrintCleanup: (() => void) | null = null;

function delay(milliseconds: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, milliseconds);
  });
}

function copyFormValues(source: HTMLElement, clone: HTMLElement) {
  const sourceFields = source.querySelectorAll<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >("input, select, textarea");
  const cloneFields = clone.querySelectorAll<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >("input, select, textarea");

  sourceFields.forEach((field, index) => {
    const cloneField = cloneFields[index];
    if (!cloneField) return;

    if (field instanceof HTMLInputElement) {
      const clonedInput = cloneField as HTMLInputElement;
      clonedInput.setAttribute("value", field.value);
      if (field.checked) clonedInput.setAttribute("checked", "checked");
      else clonedInput.removeAttribute("checked");
    } else if (field instanceof HTMLTextAreaElement) {
      cloneField.textContent = field.value;
    } else if (field instanceof HTMLSelectElement) {
      const clonedSelect = cloneField as HTMLSelectElement;
      Array.from(clonedSelect.options).forEach((option, optionIndex) => {
        if (optionIndex === field.selectedIndex) {
          option.setAttribute("selected", "selected");
        } else {
          option.removeAttribute("selected");
        }
      });
    }
  });
}

function stripInteractiveContent(clone: HTMLElement) {
  clone
    .querySelectorAll(
      ".no-print, .print-toolbar, button, script, [data-print-hidden='true']",
    )
    .forEach((element) => element.remove());
}

/**
 * يطبق ترتيب الطباعة (من الأقدم إلى الأحدث أو العكس حسب إعدادات الطباعة والعرض)
 * ويعيد ترقيم خلايا المسلسل [data-print-serial] في الجداول المطبوعة.
 */
function applyPrintOrder(clone: HTMLElement) {
  const displayOrder =
    document.body.dataset.displayOrder === "oldest-first"
      ? "oldest-first"
      : "newest-first";
  const printOrder =
    document.body.dataset.printOrder === "newest-first"
      ? "newest-first"
      : "oldest-first";

  clone
    .querySelectorAll<HTMLElement>(
      '[data-print-chronological="true"], [data-print-order="oldest-first"]',
    )
    .forEach((container) => {
      const sourceOrderAttribute =
        container.getAttribute("data-print-source-order");
      const sourceOrder =
        sourceOrderAttribute === "newest-first" ||
        sourceOrderAttribute === "oldest-first"
          ? sourceOrderAttribute
          : displayOrder;
      const shouldReverseChronological = sourceOrder !== printOrder;
      const isLegacyOldestOnly =
        container.getAttribute("data-print-order") === "oldest-first" &&
        container.getAttribute("data-print-chronological") !== "true";
      if (isLegacyOldestOnly && printOrder !== "oldest-first") return;
      if (!isLegacyOldestOnly && !shouldReverseChronological) return;

      const children = Array.from(container.children);
      if (children.length < 2) return;
      for (let index = children.length - 1; index >= 0; index -= 1) {
        container.appendChild(children[index]);
      }
    });

  // يعيد ترقيم أي مسلسل داخل حاوية زمنية، وليس خلايا الجداول فقط، حتى تبقى
  // مسلسلات بطاقات العهد والأقسام الأخرى متطابقة مع ترتيب الطباعة.
  clone
    .querySelectorAll<HTMLElement>(
      '[data-print-chronological="true"], [data-print-order="oldest-first"]',
    )
    .forEach((container) => {
      const serialCells = Array.from(
        container.querySelectorAll<HTMLElement>("[data-print-serial]"),
      ).filter(
        (cell) =>
          cell.closest(
            '[data-print-chronological="true"], [data-print-order="oldest-first"]',
          ) === container,
      );
      serialCells.forEach((cell, index) => {
        cell.textContent = String(index + 1);
      });
    });

  clone.querySelectorAll<HTMLElement>("table").forEach((table) => {
    const serialCells = table.querySelectorAll<HTMLElement>(
      "tbody [data-print-serial]",
    );
    serialCells.forEach((cell, index) => {
      cell.textContent = String(index + 1);
    });
  });
}

function applyPrintPreferences(clone: HTMLElement, options: PrintOptions) {
  const bodyClasses = document.body.classList;

  if (bodyClasses.contains("print-hide-brand")) {
    clone.querySelectorAll(".print-brand").forEach((brand) => brand.remove());
  }

  const section =
    options.section ??
    (bodyClasses.contains("print-only-summary")
      ? "summary"
      : bodyClasses.contains("print-only-detail")
        ? "detail"
        : "both");

  if (section === "summary") {
    clone.querySelectorAll(".report-detail").forEach((element) => element.remove());
  } else if (section === "detail") {
    clone
      .querySelectorAll(".report-summary")
      .forEach((element) => element.remove());
  }
}

function keepOneBrand(clone: HTMLElement) {
  const globalBrand = clone.querySelector(".dashboard-global-print-brand");
  const reportBrands = Array.from(clone.querySelectorAll(".print-brand")).filter(
    (brand) => !globalBrand?.contains(brand),
  );

  // تقرير واحد يطبع ترويسته الخاصة (وفيها عوامل التصفية المطبقة)، أما
  // التقارير متعددة البطاقات فتبقى الترويسة العامة لتجنب تكرارها.
  if (reportBrands.length === 1) {
    globalBrand?.remove();
    return;
  }

  if (globalBrand) {
    reportBrands.forEach((brand) => brand.remove());
    return;
  }

  reportBrands.slice(1).forEach((brand) => brand.remove());
}

function buildSingleRecordClone(source: HTMLElement) {
  if (source.tagName === "TR") {
    const sourceTable = source.closest("table");
    const wrapper = document.createElement("table");
    wrapper.className = `${sourceTable?.className ?? "resident-table"} print-single-row-table`;
    if (sourceTable?.tHead) {
      wrapper.appendChild(sourceTable.tHead.cloneNode(true));
    }
    const body = document.createElement("tbody");
    body.appendChild(source.cloneNode(true));
    wrapper.appendChild(body);
    return wrapper;
  }

  return source.cloneNode(true) as HTMLElement;
}

function findPrintableDocument() {
  const documents = Array.from(
    document.querySelectorAll<HTMLElement>(".printable-document-content"),
  );
  return (
    documents.find((element) => {
      const style = window.getComputedStyle(element);
      return style.display !== "none" && style.visibility !== "hidden";
    }) ??
    documents[documents.length - 1] ??
    null
  );
}

function copyStyles(targetDocument: Document) {
  const head = targetDocument.head;

  document
    .querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')
    .forEach((link) => {
      const clone = link.cloneNode(true) as HTMLLinkElement;
      head.appendChild(clone);
    });

  document.querySelectorAll<HTMLStyleElement>("style").forEach((style) => {
    head.appendChild(style.cloneNode(true));
  });

  const reset = targetDocument.createElement("style");
  reset.textContent = `
    @media print {
      html, body {
        width: 100% !important;
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
      }
      body {
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
        -webkit-font-smoothing: auto !important;
        -moz-osx-font-smoothing: auto !important;
        text-rendering: optimizeLegibility;
      }
      .dashboard-print-area:not(.thermal-receipt-print) {
        position: static !important;
        inset: auto !important;
        width: auto !important;
        max-width: none !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      .dashboard-print-area button,
      .dashboard-print-area .no-print,
      .dashboard-print-area .print-toolbar {
        display: none !important;
      }
      .printable-document-content {
        position: static !important;
        inset: auto !important;
        width: auto !important;
        max-width: none !important;
        max-height: none !important;
        margin: 0 !important;
        padding: 0 !important;
        overflow: visible !important;
        box-shadow: none !important;
        border-radius: 0 !important;
      }
      .modal-backdrop,
      .resident-profile-print-backdrop {
        position: static !important;
        inset: auto !important;
        display: block !important;
        padding: 0 !important;
        overflow: visible !important;
        background: transparent !important;
        backdrop-filter: none !important;
      }
      .modal-container,
      .resident-profile-print-backdrop .modal-container {
        width: 100% !important;
        max-width: none !important;
        max-height: none !important;
        overflow: visible !important;
        border-radius: 0 !important;
        box-shadow: none !important;
      }
      .print-single-target {
        position: static !important;
        inset: auto !important;
        width: auto !important;
        max-height: none !important;
        overflow: visible !important;
      }
      .print-brand {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .print-brand-logo img {
        max-width: 82px;
        max-height: 82px;
      }
      table {
        max-width: 100% !important;
      }
      thead {
        display: table-header-group;
      }
      tr {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      img, svg {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .report-detail,
      .report-summary {
        break-inside: auto;
      }
    }
  `;
  head.appendChild(reset);
}

async function waitForFrameAssets(frameDocument: Document) {
  const waits: Promise<unknown>[] = [];

  frameDocument
    .querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')
    .forEach((link) => {
      if (link.sheet) return;
      waits.push(
        new Promise<void>((resolve) => {
          link.addEventListener("load", () => resolve(), { once: true });
          link.addEventListener("error", () => resolve(), { once: true });
        }),
      );
    });

  Array.from(frameDocument.images).forEach((image) => {
    if (image.complete) return;
    waits.push(
      new Promise<void>((resolve) => {
        image.addEventListener("load", () => resolve(), { once: true });
        image.addEventListener("error", () => resolve(), { once: true });
      }),
    );
  });

  if (frameDocument.fonts) {
    waits.push(frameDocument.fonts.ready);
  }

  await Promise.race([Promise.all(waits), delay(1800)]);
}

function cleanupFrame(frame: HTMLIFrameElement) {
  frame.remove();
  if (activePrintFrame === frame) activePrintFrame = null;
}

/**
 * يطبع النسخة داخل الصفحة نفسها بدل إطار مخفي، فتستخدم نفس تخطيط وفونتات
 * الصفحة الأصلية. هذا يمنع كروم من تصغير محتوى الإطار عند الطباعة، وهو سبب
 * ظهور الخطوط رفيعة أو باهتة في النسخة المطبوعة من داخل البرنامج.
 */
async function printInMainDocument(
  clone: HTMLElement,
  mode: PrintMode,
  options: PrintOptions,
) {
  activePrintCleanup?.();
  document.getElementById("print-clone-root")?.remove();
  document.body.classList.remove("print-clone-active");

  clone.classList.remove("dashboard-print-area");

  const root = document.createElement("div");
  root.id = "print-clone-root";
  root.className = "dashboard-print-area";
  if (mode === "view") root.classList.add("print-view-document");
  if (mode === "document") root.classList.add("print-single-document");
  if (mode === "single") root.classList.add("print-single-record-document");
  root.appendChild(clone);
  document.body.appendChild(root);
  document.body.classList.add("print-clone-active");

  // اتجاه الورق المطلوب من زر الطباعة يتجاوز إعداد شريط الطباعة العام.
  document.getElementById("print-clone-page-style")?.remove();
  let pageStyle: HTMLStyleElement | null = null;
  if (options.orientation) {
    pageStyle = document.createElement("style");
    pageStyle.id = "print-clone-page-style";
    pageStyle.textContent = `@media print { @page { size: A4 ${options.orientation}; margin: 8mm; } }`;
    document.head.appendChild(pageStyle);
  }

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    root.remove();
    pageStyle?.remove();
    document.body.classList.remove("print-clone-active");
    window.removeEventListener("afterprint", finish);
    if (activePrintCleanup === finish) activePrintCleanup = null;
  };

  activePrintCleanup = finish;
  window.addEventListener("afterprint", finish, { once: true });
  window.setTimeout(finish, 60_000);

  // مهلة قصيرة لضمان تطبيق أنماط الطباعة وتحميل الشعار قبل فتح المعاينة.
  await delay(80);

  try {
    window.focus();
    window.print();
  } catch {
    finish();
  }
}

async function printClone(
  clone: HTMLElement,
  mode: PrintMode,
  options: PrintOptions,
) {
  activePrintCleanup?.();
  if (activePrintFrame) {
    cleanupFrame(activePrintFrame);
  }

  const thermal = mode === "receipt";
  const thermalWidthMm = Math.max(40, options.thermalWidthMm ?? 72);

  stripInteractiveContent(clone);
  applyPrintOrder(clone);
  applyPrintPreferences(clone, options);
  if (mode === "view" || mode === "document") keepOneBrand(clone);

  // الطباعة العادية تُنفذ داخل الصفحة نفسها لتطابق جودة الطباعة المباشرة
  // (Ctrl+P)، بينما تبقى الإيصالات الحرارية في إطار مستقل لضبط مقاس 80 مم.
  if (!thermal) {
    await printInMainDocument(clone, mode, options);
    return;
  }

  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("title", options.title ?? "طباعة");
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${thermalWidthMm}mm;height:700px;border:0;opacity:0;pointer-events:none;z-index:-1;`;
  document.body.appendChild(frame);
  activePrintFrame = frame;

  const frameDocument = frame.contentDocument;
  const frameWindow = frame.contentWindow;
  if (!frameDocument || !frameWindow) {
    cleanupFrame(frame);
    return;
  }

  frameDocument.open();
  frameDocument.write(
    '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8" /></head><body></body></html>',
  );
  frameDocument.close();
  frameDocument.title = options.title ?? document.title;

  copyStyles(frameDocument);

  const wrapper = frameDocument.createElement("div");
  wrapper.className = "dashboard-print-area thermal-receipt-print";
  const thermalPaperWidthMm: ThermalPaperWidthMm =
    thermalWidthMm <= 50 ? 58 : 80;
  wrapper.style.width = `${thermalWidthMm}mm`;
  wrapper.style.maxWidth = `${thermalWidthMm}mm`;
  wrapper.style.setProperty("--thermal-width", `${thermalWidthMm}mm`);
  wrapper.style.setProperty(
    "--thermal-font-size",
    `${thermalFontSizePx(
      thermalPaperWidthMm,
      options.thermalFontSize ?? "large",
    )}px`,
  );
  if (options.thermalShowLogo === false) {
    wrapper.classList.add("thermal-no-logo");
  }

  wrapper.appendChild(clone);
  frameDocument.body.className = Array.from(document.body.classList)
    .filter((className) => !className.startsWith("print-current-view"))
    .filter((className) => !className.startsWith("print-document-only"))
    .filter((className) => !className.startsWith("print-single-record"))
    .filter((className) => !className.startsWith("print-only-summary"))
    .filter((className) => !className.startsWith("print-only-detail"))
    .join(" ");
  frameDocument.body.setAttribute("dir", "rtl");
  frameDocument.body.appendChild(wrapper);

  await waitForFrameAssets(frameDocument);
  await delay(60);

  if (thermal) {
    // كروم يتجاهل size: 72mm auto، لذلك نقيس ارتفاع الإيصال ونمرر مقاسًا
    // صريحًا للورق. نستخدم ارتفاع المحتوى الفعلي مع هامش أمان صغير، ونبقي
    // الارتفاع أكبر من العرض قليلًا حتى لا يعتبره كروم/ويندوز صفحة عرضية.
    // نقيس محتوى الإيصال نفسه فقط، لأن هوامش الحاوية تُلغى في الطباعة.
    const contentHeightPx = Math.max(
      clone.scrollHeight,
      clone.getBoundingClientRect().height,
      1,
    );
    const contentHeightMm =
      Math.ceil(((contentHeightPx * 25.4) / 96) * 10) / 10;
    const heightMm = Math.max(contentHeightMm + 0.4, thermalWidthMm + 0.1);
    const pageStyle = frameDocument.createElement("style");
    pageStyle.textContent = `@page { size: ${thermalWidthMm}mm ${heightMm.toFixed(1)}mm; margin: 0; }
      @media print {
        html, body { margin: 0 !important; padding: 0 !important; }
        body { width: ${thermalWidthMm}mm !important; }
      }`;
    frameDocument.head.appendChild(pageStyle);
  }

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    window.setTimeout(() => cleanupFrame(frame), 120);
  };

  frameWindow.addEventListener("afterprint", finish, { once: true });
  window.setTimeout(finish, 60_000);

  try {
    frameWindow.focus();
    frameWindow.print();
  } catch {
    cleanupFrame(frame);
  }
}

/**
 * يستقبل إعدادات الطباعة أو حدث النقر القادم من onClick ويتجاهل الحدث.
 * بهذا يمكن استخدام الدالة مباشرة كمعالج onClick دون أغلفة إضافية.
 */
function resolvePrintOptions(
  value?: PrintOptions | { nativeEvent?: unknown } | null,
): PrintOptions {
  if (!value || typeof value !== "object") return {};
  if ("section" in value || "title" in value || "orientation" in value) {
    return value as PrintOptions;
  }
  return {};
}

/**
 * يطبع لوحة الشاشة الحالية داخل إطار مستقل، مع تطبيق تفضيلات الطباعة
 * (الشعار / عوامل التصفية / الملخص فقط / التفاصيل فقط) دون المساس بالصفحة.
 */
export function printCurrentView(
  options?: PrintOptions | { nativeEvent?: unknown } | null,
) {
  const source =
    document.querySelector<HTMLElement>(".dashboard-print-area") ??
    document.querySelector<HTMLElement>("main");
  if (!source) return;

  const clone = source.cloneNode(true) as HTMLElement;
  copyFormValues(source, clone);
  void printClone(clone, "view", resolvePrintOptions(options));
}

/**
 * يطبع وثيقة داخل نافذة منبثقة فقط (ملف النزيل / كشف الحساب).
 */
export function printDocument(
  element?: HTMLElement | null,
  options: PrintOptions = {},
) {
  const source = element ?? findPrintableDocument();
  if (!source) {
    printCurrentView(options);
    return;
  }

  const clone = source.cloneNode(true) as HTMLElement;
  copyFormValues(source, clone);
  void printClone(clone, "document", options);
}

export function printSingleRecord(
  element: HTMLElement,
  options: PrintOptions = {},
) {
  if (!element) return;
  const clone = buildSingleRecordClone(element);
  copyFormValues(element, clone);
  void printClone(clone, "single", options);
}

/**
 * يطبع إيصالًا على ورق حراري (Rongta RP350 افتراضيًا) مع ضبط العرض على
 * منطقة الطباعة الفعلية وارتفاع الصفحة على ارتفاع المحتوى، بحد أدنى يضمن
 * أن تبقى الصفحة طولية (Portrait) ولا يطبعها ويندوز بالعرض.
 */
export function printThermalReceipt(
  element?: HTMLElement | null,
  options: PrintOptions = {},
) {
  if (!element) return;

  const settings = readThermalPrintSettings();
  const paperWidthMm = options.thermalPaperWidthMm ?? settings.paperWidthMm;
  const printableWidthMm = thermalPrintableWidthMm(paperWidthMm);

  const clone = element.cloneNode(true) as HTMLElement;
  copyFormValues(element, clone);
  void printClone(clone, "receipt", {
    ...options,
    thermalWidthMm: options.thermalWidthMm ?? printableWidthMm,
    thermalFontSize: options.thermalFontSize ?? settings.fontSize,
    thermalShowLogo: options.thermalShowLogo ?? settings.showLogo,
    title: options.title ?? "إيصال حراري",
  });
}
