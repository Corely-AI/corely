BEGIN;

SET LOCAL lock_timeout = '2s';

ALTER TABLE "commerce"."VendorBill"
  ADD COLUMN "amountScale" INTEGER,
  ADD COLUMN "pendingWholeDongBasis" BOOLEAN,
  ADD COLUMN "subtotalMinor" DECIMAL(16, 0),
  ADD COLUMN "taxMinor" DECIMAL(16, 0),
  ADD COLUMN "totalMinor" DECIMAL(16, 0),
  ADD COLUMN "paidMinor" DECIMAL(16, 0),
  ADD COLUMN "dueMinor" DECIMAL(16, 0),
  ADD CONSTRAINT "VendorBill_whole_dong_basis" CHECK (
    "amountScale" IS NULL OR ("amountScale" = 0 AND "currency" IS NOT NULL AND "currency" = 'VND')
  ) NOT VALID,
  ADD CONSTRAINT "VendorBill_pending_whole_dong_basis" CHECK (
    "pendingWholeDongBasis" IS DISTINCT FROM TRUE OR
    ("currency" IS NULL AND "amountScale" IS NULL AND "sourceFilename" IS NOT NULL)
  ) NOT VALID,
  ADD CONSTRAINT "VendorBill_expanded_amounts" CHECK (
    ("subtotalMinor" IS NULL OR "subtotalCents" = 0) AND
    ("taxMinor" IS NULL OR "taxCents" = 0) AND
    ("totalMinor" IS NULL OR "totalCents" = 0) AND
    ("paidMinor" IS NULL OR "paidCents" = 0) AND
    ("dueMinor" IS NULL OR "dueCents" = 0)
  ) NOT VALID;

ALTER TABLE "commerce"."VendorBillLine"
  ADD COLUMN "unitCostMinor" DECIMAL(16, 0),
  ADD CONSTRAINT "VendorBillLine_expanded_cost" CHECK (
    "unitCostMinor" IS NULL OR "unitCostCents" = 0
  ) NOT VALID;

ALTER TABLE "commerce"."BillPayment"
  ADD COLUMN "amountMinor" DECIMAL(16, 0),
  ADD CONSTRAINT "BillPayment_expanded_amount" CHECK (
    "amountMinor" IS NULL OR "amountCents" = 0
  ) NOT VALID;

COMMIT;
