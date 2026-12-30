export const DEFAULT_GATE_PHOTO_RETENTION_DAYS = 10;
export const MIN_GATE_PHOTO_RETENTION_DAYS = 1;
export const MAX_GATE_PHOTO_RETENTION_DAYS = 3650;

export function normalizeGatePhotoRetentionDays(value: unknown) {
  const parsed =
    typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_GATE_PHOTO_RETENTION_DAYS;
  return Math.min(
    MAX_GATE_PHOTO_RETENTION_DAYS,
    Math.max(MIN_GATE_PHOTO_RETENTION_DAYS, Math.trunc(parsed)),
  );
}

/**
 * تاريخ انتهاء الاحتفاظ يبدأ من يوم التقاط الصورة وليس من يوم تسجيل الزيارة.
 */
export function calculateGatePhotoExpiry(
  capturedAt: Date,
  retentionDays: number,
) {
  const safeDays = normalizeGatePhotoRetentionDays(retentionDays);
  return new Date(capturedAt.getTime() + safeDays * 24 * 60 * 60 * 1000);
}

/**
 * يستخدم وقت التقاط الصورة القادم من الهاتف إن كان صالحًا، مع منع التواريخ
 * المستقبلية من تمديد مدة الاحتفاظ دون داعٍ.
 */
export function normalizeGatePhotoCapturedAt(
  value: Date | string | number | null | undefined,
  now = new Date(),
) {
  if (value instanceof Date) {
    return value.getTime() > now.getTime() || !Number.isFinite(value.getTime())
      ? now
      : value;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) && parsed.getTime() <= now.getTime()
      ? parsed
      : now;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = new Date(value);
    return parsed.getTime() <= now.getTime() ? parsed : now;
  }
  return now;
}

export function isGatePhotoExpired(expiresAt: string | Date, now = new Date()) {
  const time =
    expiresAt instanceof Date ? expiresAt.getTime() : Date.parse(expiresAt);
  return !Number.isFinite(time) || time <= now.getTime();
}
