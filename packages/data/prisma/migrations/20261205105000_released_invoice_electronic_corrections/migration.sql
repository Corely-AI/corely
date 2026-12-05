ALTER TABLE billing."Invoice" ADD COLUMN "releasedRejectedCorrectionAt" TIMESTAMPTZ(6);
ALTER TABLE billing."Invoice" ADD CONSTRAINT "Invoice_released_rejected_correction_check"
CHECK ("releasedRejectedCorrectionAt" IS NULL OR (
  "status" = 'CANCELED' AND "currency" = 'VND'
  AND "sourceType" IS NOT DISTINCT FROM 'invoice_correction'
  AND "sourceId" IS NOT NULL AND "number" IS NOT NULL
)) NOT VALID;
