export type ThermalPaperWidthMm = 80 | 58;

export type ThermalFontSize = "normal" | "large" | "xlarge";

export type ThermalPrintSettings = {
  /** عرض بكرة الورق، وليس العرض القابل للطباعة. */
  paperWidthMm: ThermalPaperWidthMm;
  fontSize: ThermalFontSize;
  showLogo: boolean;
};

export const defaultThermalPrintSettings: ThermalPrintSettings = {
  paperWidthMm: 80,
  fontSize: "large",
  showLogo: true,
};

const storageKey = "qithara.thermal-print-settings.v1";
const changeEvent = "qithara:thermal-print-settings-change";

let cachedRaw: string | null | undefined;
let cachedSettings: ThermalPrintSettings = defaultThermalPrintSettings;

function isPaperWidth(value: unknown): value is ThermalPaperWidthMm {
  return value === 80 || value === 58;
}

function isFontSize(value: unknown): value is ThermalFontSize {
  return value === "normal" || value === "large" || value === "xlarge";
}

function parseSettings(raw: string | null): ThermalPrintSettings {
  if (!raw) return defaultThermalPrintSettings;

  try {
    const parsed = JSON.parse(raw) as Partial<ThermalPrintSettings>;
    return {
      paperWidthMm: isPaperWidth(parsed.paperWidthMm)
        ? parsed.paperWidthMm
        : defaultThermalPrintSettings.paperWidthMm,
      fontSize: isFontSize(parsed.fontSize)
        ? parsed.fontSize
        : defaultThermalPrintSettings.fontSize,
      showLogo:
        typeof parsed.showLogo === "boolean"
          ? parsed.showLogo
          : defaultThermalPrintSettings.showLogo,
    };
  } catch {
    return defaultThermalPrintSettings;
  }
}

/**
 * إعدادات الطباعة الحرارية محفوظة محليًا لأنها تخص الطابعة الموصلة بالجهاز،
 * ولا يصح مزامنتها بين أجهزة المركز المختلفة.
 */
export function readThermalPrintSettings(): ThermalPrintSettings {
  if (typeof window === "undefined") return defaultThermalPrintSettings;

  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(storageKey);
  } catch {
    return defaultThermalPrintSettings;
  }

  if (raw === cachedRaw) return cachedSettings;
  cachedRaw = raw;
  cachedSettings = parseSettings(raw);
  return cachedSettings;
}

export function writeThermalPrintSettings(settings: ThermalPrintSettings) {
  if (typeof window === "undefined") return;

  try {
    const serialized = JSON.stringify(settings);
    window.localStorage.setItem(storageKey, serialized);
    cachedRaw = serialized;
    cachedSettings = settings;
    window.dispatchEvent(new Event(changeEvent));
  } catch {
    // تجاهل تعذر التخزين (وضع التصفح الخاص مثلًا)؛ تظل القيم الافتراضية صالحة.
  }
}

/** اشتراك يسمح لواجهة الإعدادات بقراءة القيم المحفوظة دون setState داخل effect. */
export function subscribeThermalPrintSettings(listener: () => void) {
  if (typeof window === "undefined") return () => {};

  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) {
      cachedRaw = undefined;
      listener();
    }
  };
  const onLocalChange = () => listener();

  window.addEventListener("storage", onStorage);
  window.addEventListener(changeEvent, onLocalChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(changeEvent, onLocalChange);
  };
}

export function getThermalPrintServerSnapshot(): ThermalPrintSettings {
  return defaultThermalPrintSettings;
}

/**
 * عرض المنطقة المطبوعة الفعلي لمقاس الورق. ورق 80 مم في Rongta RP350
 * يُعرّف في ويندوز بعرض 72.1 مم، ولذلك نستخدم 72 مم حتى لا يقوم كروم
 * بتصغير المحتوى ليدخل في منطقة الطباعة.
 */
export function thermalPrintableWidthMm(paperWidthMm: ThermalPaperWidthMm) {
  return paperWidthMm === 58 ? 48 : 72;
}

/** حجم خط الإيصال بالبكسل حسب مقاس الورق؛ 96px = بوصة عند الطباعة. */
export function thermalFontSizePx(
  paperWidthMm: ThermalPaperWidthMm,
  fontSize: ThermalFontSize,
) {
  if (paperWidthMm === 58) {
    return { normal: 10.5, large: 12, xlarge: 13.5 }[fontSize];
  }

  return { normal: 12, large: 13.5, xlarge: 15 }[fontSize];
}
