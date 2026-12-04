-- إعادة ترقيم أصناف الثلاجة إلى 1..N بلا فجوات، مع تحديث كل الجداول
-- المرتبطة برقم الصنف داخل العبارة نفسها حتى لا تتعارض قيود المفاتيح الأجنبية.
--
-- ننقل الأرقام أولًا إلى نطاق مؤقت أعلى من آخر رقم، ثم نضغطها إلى 1..N.
WITH shift AS (
  SELECT coalesce(max("رقم الصنف"), 0) + 1 AS amount
  FROM "راس الثلاجة"
),
parent_update AS (
  UPDATE "راس الثلاجة"
  SET "رقم الصنف" = "رقم الصنف" + (SELECT amount FROM shift)
  RETURNING 1
),
ledger_update AS (
  UPDATE "اطراف الثلاجة"
  SET "رقم الصنف" = "رقم الصنف" + (SELECT amount FROM shift)
  RETURNING 1
),
invoice_line_update AS (
  UPDATE "اطراف فواتير البيع"
  SET refrigerator_item_number =
    refrigerator_item_number + (SELECT amount FROM shift)
  RETURNING 1
)
SELECT 1;

WITH mapping AS (
  SELECT "رقم الصنف" AS old_value,
    row_number() OVER (ORDER BY "رقم الصنف") AS new_value
  FROM "راس الثلاجة"
),
parent_update AS (
  UPDATE "راس الثلاجة" AS target
  SET "رقم الصنف" = mapping.new_value
  FROM mapping
  WHERE target."رقم الصنف" = mapping.old_value
  RETURNING 1
),
ledger_update AS (
  UPDATE "اطراف الثلاجة" AS target
  SET "رقم الصنف" = mapping.new_value
  FROM mapping
  WHERE target."رقم الصنف" = mapping.old_value
  RETURNING 1
),
invoice_line_update AS (
  UPDATE "اطراف فواتير البيع" AS target
  SET refrigerator_item_number = mapping.new_value
  FROM mapping
  WHERE target.refrigerator_item_number = mapping.old_value
  RETURNING 1
)
SELECT 1;

-- إعادة ضبط تسلسل العمود ليبدأ الرقم التالي بعد آخر رقم موجود.
SELECT setval(
  pg_get_serial_sequence('"راس الثلاجة"', 'رقم الصنف'),
  greatest(
    coalesce((SELECT max("رقم الصنف") FROM "راس الثلاجة"), 0),
    1
  ),
  EXISTS (SELECT 1 FROM "راس الثلاجة")
);
