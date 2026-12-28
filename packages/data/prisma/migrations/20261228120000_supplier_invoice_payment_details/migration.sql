ALTER TABLE "commerce"."VendorBill" ADD COLUMN "supplierInvoiceDetails" JSONB;
ALTER TABLE "commerce"."SupplierInvoiceRequest"
    ADD COLUMN "emailSubject" TEXT,
    ADD COLUMN "emailMessage" TEXT,
    ADD COLUMN "completedWithOriginal" BOOLEAN NOT NULL DEFAULT FALSE,
    ADD CONSTRAINT "SupplierInvoiceRequest_complete_submission_required"
        CHECK ("emailSubject" IS NULL OR "vendorBillId" IS NULL OR "completedWithOriginal");
