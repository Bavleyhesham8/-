-- السماح بإجمالي البنود والأرصدة والمدفوعات الكسرية في فواتير الكانتين.
ALTER TABLE "اطراف الفاتورة"
  ALTER COLUMN "الرصيد" TYPE double precision,
  ALTER COLUMN "الاجمالى" TYPE double precision;

ALTER TABLE "resident_invoice_payments"
  ALTER COLUMN "amount" TYPE double precision;
