BEGIN;

ALTER TABLE accounting."JournalLine"
  ALTER COLUMN "amountCents" TYPE DECIMAL(16, 0);

ALTER TABLE billing."InvoiceLine"
  ALTER COLUMN "unitPriceCents" TYPE DECIMAL(16, 0);

ALTER TABLE billing."InvoicePayment"
  ALTER COLUMN "amountCents" TYPE DECIMAL(16, 0);

ALTER TABLE billing."InvoiceCreditAdjustment"
  ALTER COLUMN "amountCents" TYPE DECIMAL(16, 0);

COMMIT;
