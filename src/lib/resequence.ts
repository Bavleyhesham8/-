import "server-only";

import { sql } from "drizzle-orm";
import type { getDatabase } from "@/db";
import type { SerialNumberChange } from "@/lib/serial-number-remap";

type Database = ReturnType<typeof getDatabase>;
export type ResequenceTransaction = Parameters<
  Parameters<Database["transaction"]>[0]
>[0];

type ReferencingColumn = {
  table: string;
  column: string;
};

export type ResequenceRequest = {
  /** اسم الجدول الذي يحمل الرقم التسلسلي (بدون علامات اقتباس). */
  table: string;
  /** اسم عمود الرقم التسلسلي (بدون علامات اقتباس). */
  column: string;
  /** الأعمدة المرتبطة بالرقم في جداول أخرى، وتُحدَّث مع الجدول الأب. */
  references: ReferencingColumn[];
};

function quoteIdentifier(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}

/**
 * قفل استشاري لكل سلسلة أرقام، يُؤخذ قبل أي تعديل على الجدول الأب حتى تتسلسل
 * عمليات الحذف وإعادة الترقيم ولا تتصادم أقفال الجداول بينها.
 */
export async function lockSerialSequence(
  transaction: ResequenceTransaction,
  request: Pick<ResequenceRequest, "table" | "column">,
): Promise<void> {
  await transaction.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`resequence:${request.table}:${request.column}`}))`,
  );
}

/**
 * يبني عبارة واحدة تُحدِّث الجدول الأب وكل الجداول المرتبطة به معًا.
 *
 * لا يمكن تحديث رقم أب ما زالت صفوفه التابعة تشير إليه في عبارة منفصلة بسبب
 * قيود المفاتيح الأجنبية، لذلك نجمع التحديثات في عبارة واحدة عبر CTE. وبما أن
 * الفحص الفوري للمفاتيح الأجنبية يتم بعد نهاية العبارة، تمر التحديثات المتزامنة
 * دون انتهاك القيد.
 */
function shiftStatement(
  request: ResequenceRequest,
  amount: number,
) {
  const parentTable = quoteIdentifier(request.table);
  const parentColumn = quoteIdentifier(request.column);
  const parentUpdate = sql`parent_update as (
    update ${sql.raw(parentTable)}
    set ${sql.raw(parentColumn)} = ${sql.raw(parentColumn)} + ${amount}
    returning 1
  )`;

  const childUpdates = request.references.map((reference, index) => {
    const childTable = quoteIdentifier(reference.table);
    const childColumn = quoteIdentifier(reference.column);
    return sql`${sql.raw(`child_update_${index}`)} as (
      update ${sql.raw(childTable)}
      set ${sql.raw(childColumn)} = ${sql.raw(childColumn)} + ${amount}
      returning 1
    )`;
  });

  return sql`with ${sql.join([parentUpdate, ...childUpdates], sql`, `)} select 1`;
}

/**
 * يعيد ترقيم كل الصفوف من 1 إلى عدد الصفوف بلا فجوات، مع تحديث الأعمدة
 * المرتبطة في نفس العبارة اعتمادًا على جدول تحويل (mapping) محسوب بـ
 * row_number. تُستخدم هذه العبارة بعد نقل الأرقام إلى نطاق مؤقت مرتفع، لذلك
 * لا تتعارض الأرقام الجديدة مع أي رقم موجود.
 */
function compactStatement(request: ResequenceRequest) {
  const parentTable = quoteIdentifier(request.table);
  const parentColumn = quoteIdentifier(request.column);
  const mapping = sql`mapping as (
    select ${sql.raw(parentColumn)} as old_value,
      row_number() over (order by ${sql.raw(parentColumn)}) as new_value
    from ${sql.raw(parentTable)}
  )`;
  const parentUpdate = sql`parent_update as (
    update ${sql.raw(parentTable)} as target
    set ${sql.raw(parentColumn)} = mapping.new_value
    from mapping
    where target.${sql.raw(parentColumn)} = mapping.old_value
    returning 1
  )`;

  const childUpdates = request.references.map((reference, index) => {
    const childTable = quoteIdentifier(reference.table);
    const childColumn = quoteIdentifier(reference.column);
    return sql`${sql.raw(`child_update_${index}`)} as (
      update ${sql.raw(childTable)} as target
      set ${sql.raw(childColumn)} = mapping.new_value
      from mapping
      where target.${sql.raw(childColumn)} = mapping.old_value
      returning 1
    )`;
  });

  return sql`with ${sql.join([mapping, parentUpdate, ...childUpdates], sql`, `)} select 1`;
}

/**
 * يعيد ترقيم عمود تسلسلي بعد الحذف حتى تصبح الأرقام 1، 2، 3... بلا فجوات.
 *
 * تُحدَّث الأرقام في مرحلتين: أولًا تُنقل كل الأرقام إلى نطاق مؤقت أعلى من آخر
 * رقم، ثم تُعاد إلى نطاقها المضغوط 1..N. هذا يتجنب تعارض القيم أثناء التحديث،
 * ويحدّث الأعمدة المرتبطة في نفس العبارة. وأخيرًا تُعاد تهيئة sequence الخاص
 * بالعمود ليبدأ الرقم التالي بعد آخر رقم موجود.
 */
export async function resequenceAfterDelete(
  transaction: ResequenceTransaction,
  request: ResequenceRequest,
): Promise<SerialNumberChange[]> {
  const table = quoteIdentifier(request.table);
  const column = quoteIdentifier(request.column);

  await lockSerialSequence(transaction, request);

  // يمنع إدخال أرقام جديدة أثناء إعادة الترقيم حتى لا تختلط الأرقام المؤقتة.
  await transaction.execute(
    sql`lock table ${sql.raw(table)} in exclusive mode`,
  );

  const serialRows = (
    await transaction.execute(
      sql.raw(
        `select ${column} as old_value, row_number() over (order by ${column}) as new_value from ${table}`,
      ),
    )
  ).rows as Array<{ old_value: number | string; new_value: number | string }>;
  const renumbered = serialRows
    .map((row) => ({
      from: Number(row.old_value),
      to: Number(row.new_value),
    }))
    .filter((change) => change.from !== change.to);
  const maxValue = serialRows.reduce(
    (highest, row) => Math.max(highest, Number(row.old_value)),
    0,
  );

  if (serialRows.length > 0) {
    // نطاق مؤقت أعلى من أي رقم حالي، ثم ضغط كل الأرقام إلى 1..N.
    await transaction.execute(shiftStatement(request, maxValue + 1));
    await transaction.execute(compactStatement(request));
  }

  const sequence = await transaction.execute(
    sql`select pg_get_serial_sequence(${quoteIdentifier(request.table)}, ${request.column}) as sequence_name`,
  );
  const sequenceName = (
    sequence.rows as Array<{ sequence_name: string | null }>
  )[0]?.sequence_name;
  if (!sequenceName) return renumbered;

  await transaction.execute(
    sql`select setval(
      ${sequenceName}::regclass,
      greatest(coalesce((select max(${sql.raw(column)}) from ${sql.raw(table)}), 0), 1),
      exists(select 1 from ${sql.raw(table)})
    )`,
  );

  return renumbered;
}

export const canteenItemReferences: ReferencingColumn[] = [
  { table: "طرف الكانين", column: "رقم" },
  { table: "راس الكانتين", column: "رقم الصنف" },
  { table: "اطراف الكانتين", column: "رقم الصنف" },
  { table: "مشتريات النزلاء", column: "canteen_item_number" },
];

export const refrigeratorItemReferences: ReferencingColumn[] = [
  { table: "اطراف الثلاجة", column: "رقم الصنف" },
  { table: "اطراف فواتير البيع", column: "refrigerator_item_number" },
];

export const residentInvoiceReferences: ReferencingColumn[] = [
  { table: "اطراف الفاتورة", column: "رقم" },
  { table: "resident_invoice_payments", column: "invoice_number" },
  { table: "resident_invoice_voids", column: "invoice_number" },
];

export const meatInvoiceReferences: ReferencingColumn[] = [
  { table: "اطراف فواتير البيع", column: "رقم" },
  { table: "meat_sale_payments", column: "invoice_number" },
  { table: "meat_sale_voids", column: "invoice_number" },
];
