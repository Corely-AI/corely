ALTER TABLE "billing"."TaxProfile" ADD COLUMN "vietnamVat" JSONB;
ALTER TABLE "billing"."InvoiceLine" ADD COLUMN "vietnamVatClassificationId" TEXT;
