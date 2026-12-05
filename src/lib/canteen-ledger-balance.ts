import type { CanteenMovementShape } from "@/lib/canteen-movement-direction";

export type CanteenLedgerBalanceRow = CanteenMovementShape & {
  balance: number;
};

export type CanteenLedgerBalanceUpdate = {
  balance: number;
  incoming: number | null;
  incomingDate: string | null;
  outgoing: number | null;
  outgoingDate: string | null;
  needsReview?: boolean;
};

/**
 * يبني تحديث رصيد حركة كانتين مع تطبيع السجلات القديمة التي تحمل صفرًا في
 * الجهة غير المستخدمة بدل NULL. قيد اتجاه الحركة في قاعدة البيانات يرفض
 * تحديث الرصيد وحده لمثل هذه السجلات، لذلك نُصفّر الجهة غير المستخدمة في نفس
 * التحديث مع الحفاظ على صافي الكمية.
 *
 * السجلات التي تحمل كمية موجبة في الجهتين تُطبّع إلى صافي الحركة في جهة واحدة
 * وتُعلَّم للمراجعة، لأن قيد الاتجاه لا يسمح ببقاء الجهتين. وإذا كان صافيها
 * صفرًا فلا يمكن تمثيلها بحركة صحيحة، لذلك يعيد الدالة null لها.
 */
export function canteenLedgerBalanceUpdate(
  row: CanteenLedgerBalanceRow,
  balance: number,
): CanteenLedgerBalanceUpdate | null {
  const incoming = row.incoming ?? 0;
  const outgoing = row.outgoing ?? 0;
  const hasIncoming = incoming > 0;
  const hasOutgoing = outgoing > 0;
  if (!hasIncoming && !hasOutgoing) return null;

  if (hasIncoming && hasOutgoing) {
    const net = incoming - outgoing;
    if (Math.abs(net) <= 1e-9) return null;
    return net > 0
      ? {
          balance,
          incoming: net,
          incomingDate: row.incomingDate,
          outgoing: null,
          outgoingDate: null,
          needsReview: true,
        }
      : {
          balance,
          incoming: null,
          incomingDate: null,
          outgoing: Math.abs(net),
          outgoingDate: row.outgoingDate,
          needsReview: true,
        };
  }

  if (hasIncoming) {
    return {
      balance,
      incoming,
      incomingDate: row.incomingDate,
      outgoing: null,
      outgoingDate: null,
    };
  }

  return {
    balance,
    incoming: null,
    incomingDate: null,
    outgoing,
    outgoingDate: row.outgoingDate,
  };
}
