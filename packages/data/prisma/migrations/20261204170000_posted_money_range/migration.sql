BEGIN;

SET LOCAL lock_timeout = '2s';

ALTER TABLE accounting."JournalLine"
  ADD COLUMN "amountMinor" DECIMAL(16, 0),
  ADD CONSTRAINT "JournalLine_expanded_amount" CHECK ("amountMinor" IS NULL OR "amountCents" = 0) NOT VALID;

ALTER TABLE billing."InvoiceLine"
  ADD COLUMN "unitPriceMinor" DECIMAL(16, 0),
  ADD CONSTRAINT "InvoiceLine_expanded_price" CHECK ("unitPriceMinor" IS NULL OR "unitPriceCents" = 0) NOT VALID;

ALTER TABLE billing."InvoicePayment"
  ADD COLUMN "amountMinor" DECIMAL(16, 0),
  ADD CONSTRAINT "InvoicePayment_expanded_amount" CHECK ("amountMinor" IS NULL OR "amountCents" = 0) NOT VALID;

ALTER TABLE billing."InvoiceCreditAdjustment"
  ADD COLUMN "amountMinor" DECIMAL(16, 0),
  DROP CONSTRAINT "InvoiceCreditAdjustment_amount_positive",
  ADD CONSTRAINT "InvoiceCreditAdjustment_amount_positive" CHECK (COALESCE("amountMinor", "amountCents") > 0) NOT VALID,
  ADD CONSTRAINT "InvoiceCreditAdjustment_expanded_amount" CHECK ("amountMinor" IS NULL OR "amountCents" = 0) NOT VALID;

COMMIT;
