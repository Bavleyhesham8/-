export type CanteenMovementShape = {
  incoming: number | null;
  incomingDate: string | null;
  outgoing: number | null;
  outgoingDate: string | null;
};

/**
 * يحدد اتجاه حركة الكانتين اعتمادًا على الكمية المسجلة وليس على مجرد وجود
 * العمود، حتى لا تُعرض حركات المنصرف القديمة (التي قد تحتوي على صفر في عمود
 * الوارد) ضمن الوارد.
 */
export function canteenMovementDirection(
  movement: CanteenMovementShape,
): "in" | "out" {
  const hasIncoming = (movement.incoming ?? 0) > 0;
  const hasOutgoing = (movement.outgoing ?? 0) > 0;

  if (hasOutgoing && !hasIncoming) return "out";
  if (hasIncoming && !hasOutgoing) return "in";

  if (hasIncoming && hasOutgoing) {
    // سجل قديم يحمل القيمتين: نرجّح الجهة التي لها تاريخ صرف.
    if (movement.outgoingDate && !movement.incomingDate) return "out";
    if (movement.incomingDate && !movement.outgoingDate) return "in";
    return "out";
  }

  if (movement.outgoingDate && !movement.incomingDate) return "out";
  return "in";
}

export function canteenMovementDate(
  movement: CanteenMovementShape,
): string {
  const direction = canteenMovementDirection(movement);
  return (
    (direction === "in" ? movement.incomingDate : movement.outgoingDate) ??
    movement.incomingDate ??
    movement.outgoingDate ??
    ""
  );
}

export function canteenMovementQuantity(
  movement: CanteenMovementShape,
): number {
  return canteenMovementDirection(movement) === "in"
    ? (movement.incoming ?? 0)
    : (movement.outgoing ?? 0);
}
