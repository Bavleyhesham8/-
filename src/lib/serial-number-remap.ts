export type SerialNumberChange = {
  from: number;
  to: number;
};

export function buildSerialNumberMap(
  changes: readonly SerialNumberChange[],
): Map<number, number> {
  return new Map(changes.map(({ from, to }) => [from, to]));
}

export function remapSerialNumber(
  value: number,
  map: ReadonlyMap<number, number>,
): number {
  return map.get(value) ?? value;
}

/**
 * يبني خريطة إعادة ترقيم محلية بنفس قاعدة الضغط المطبقة في قاعدة البيانات:
 * ترتيب الأرقام المتبقية تصاعديًا ثم إعطاؤها 1..N. تُستخدم في وضع العرض
 * التجريبي الذي لا يعيد فيه الخادم خريطة الترقيم.
 */
export function buildRemainingSerialNumberMap(
  remaining: Iterable<number>,
): Map<number, number> {
  const sorted = [...new Set(remaining)].sort((left, right) => left - right);
  const map = new Map<number, number>();
  sorted.forEach((value, index) => {
    const next = index + 1;
    if (value !== next) map.set(value, next);
  });
  return map;
}
