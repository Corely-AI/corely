ALTER TABLE "commerce"."VendorBill" ADD COLUMN "supplierInvoiceDetails" JSONB;
ALTER TABLE "commerce"."SupplierInvoiceRequest"
    ADD COLUMN "emailSubject" TEXT,
    ADD COLUMN "emailMessage" TEXT;
