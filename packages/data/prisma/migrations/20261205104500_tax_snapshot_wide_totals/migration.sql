BEGIN;

SET LOCAL lock_timeout = '2s';

ALTER TABLE billing."TaxSnapshot"
  ADD COLUMN "subtotalAmountMinor" DECIMAL(16, 0),
  ADD COLUMN "taxTotalAmountMinor" DECIMAL(16, 0),
  ADD COLUMN "totalAmountMinor" DECIMAL(16, 0),
  ADD CONSTRAINT "TaxSnapshot_expanded_totals" CHECK (
    ("subtotalAmountMinor" IS NULL OR "subtotalAmountCents" = 0)
    AND ("taxTotalAmountMinor" IS NULL OR "taxTotalAmountCents" = 0)
    AND ("totalAmountMinor" IS NULL OR "totalAmountCents" = 0)
  ) NOT VALID;

COMMIT;
