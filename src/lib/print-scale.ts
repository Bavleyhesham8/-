/**
 * مقياس حجم محتوى الطباعة (الخط والجداول معًا).
 * القيمة 1 = الحجم الطبيعي، وأقل من 1 يصغّر المحتوى حتى تدخل الأعمدة
 * الكثيرة داخل ورقة A4 الطولية، وأكثر من 1 يكبّره.
 *
 * الإعداد يُحفظ محليًا لأن مقاس الورق وطريقة الطباعة تخص جهاز المستخدم.
 */

export const MIN_PRINT_SCALE = 0.55;
export const MAX_PRINT_SCALE = 1.3;
export const DEFAULT_PRINT_SCALE = 1;
export const PRINT_SCALE_STEP = 0.05;

const storageKey = "qithara.print-scale.v1";
const changeEvent = "qithara:print-scale-change";

let cachedRaw: string | null | undefined;
let cachedScale: number = DEFAULT_PRINT_SCALE;

export function normalizePrintScale(value: number) {
  if (!Number.isFinite(value)) return DEFAULT_PRINT_SCALE;
  const clamped = Math.min(MAX_PRINT_SCALE, Math.max(MIN_PRINT_SCALE, value));
  return Math.round(clamped * 100) / 100;
}

export function readPrintScale(): number {
  if (typeof window === "undefined") return DEFAULT_PRINT_SCALE;

  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(storageKey);
  } catch {
    return DEFAULT_PRINT_SCALE;
  }

  if (raw === cachedRaw) return cachedScale;
  cachedRaw = raw;
  const parsed = Number(raw);
  cachedScale = raw === null ? DEFAULT_PRINT_SCALE : normalizePrintScale(parsed);
  return cachedScale;
}

export function writePrintScale(scale: number) {
  if (typeof window === "undefined") return;

  const next = normalizePrintScale(scale);
  try {
    const serialized = String(next);
    window.localStorage.setItem(storageKey, serialized);
    cachedRaw = serialized;
    cachedScale = next;
  } catch {
    cachedScale = next;
  }
  window.dispatchEvent(new Event(changeEvent));
}

export function subscribePrintScale(listener: () => void) {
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

export function getPrintScaleServerSnapshot(): number {
  return DEFAULT_PRINT_SCALE;
}

/**
 * يمرر المقياس إلى CSS عبر متغير على body، فتستخدمه قواعد الطباعة
 * في تكبير أو تصغير نسخة الطباعة وما يطبع من الشاشة مباشرة (Ctrl+P).
 */
export function applyPrintScaleToBody(scale: number) {
  if (typeof document === "undefined") return;
  const normalized = normalizePrintScale(scale);
  document.body.style.setProperty("--print-scale", String(normalized));
  document.body.dataset.printScale = String(normalized);
}
