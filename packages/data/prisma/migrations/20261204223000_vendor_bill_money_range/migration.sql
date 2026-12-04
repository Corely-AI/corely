ALTER TABLE "commerce"."VendorBill"
  ADD COLUMN "amountScale" INTEGER,
  ALTER COLUMN "subtotalCents" TYPE DECIMAL(16, 0),
  ALTER COLUMN "taxCents" TYPE DECIMAL(16, 0),
  ALTER COLUMN "totalCents" TYPE DECIMAL(16, 0),
  ALTER COLUMN "paidCents" TYPE DECIMAL(16, 0),
  ALTER COLUMN "dueCents" TYPE DECIMAL(16, 0);

ALTER TABLE "commerce"."VendorBill"
  ADD CONSTRAINT "VendorBill_whole_dong_basis" CHECK (
    "amountScale" IS NULL OR ("amountScale" = 0 AND "currency" IS NOT NULL AND "currency" = 'VND')
  );

ALTER TABLE "commerce"."VendorBillLine"
  ALTER COLUMN "unitCostCents" TYPE DECIMAL(16, 0);

ALTER TABLE "commerce"."BillPayment"
  ALTER COLUMN "amountCents" TYPE DECIMAL(16, 0);
