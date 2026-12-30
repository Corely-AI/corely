ALTER TABLE "commerce"."SupplierInvoiceRequest"
    DROP CONSTRAINT "SupplierInvoiceRequest_complete_submission_required",
    ADD CONSTRAINT "SupplierInvoiceRequest_complete_submission_required"
        CHECK (
            "emailSubject" IS NULL
            OR "vendorBillId" IS NULL
            OR "completedWithOriginal"
            OR "submissionFingerprint" IS NOT NULL
        );
