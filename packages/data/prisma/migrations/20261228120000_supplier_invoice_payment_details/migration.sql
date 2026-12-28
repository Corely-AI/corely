ALTER TABLE "commerce"."VendorBill" ADD COLUMN "supplierInvoiceDetails" JSONB;
ALTER TABLE "commerce"."SupplierInvoiceRequest"
    ADD COLUMN "emailSubject" TEXT,
    ADD COLUMN "emailMessage" TEXT,
    ADD COLUMN "confirmedDeliveryId" UUID,
    ADD COLUMN "submissionFingerprint" TEXT,
    ADD COLUMN "completedWithOriginal" BOOLEAN NOT NULL DEFAULT FALSE,
    ADD CONSTRAINT "SupplierInvoiceRequest_complete_submission_required"
        CHECK ("emailSubject" IS NULL OR "vendorBillId" IS NULL OR "completedWithOriginal"),
    ADD CONSTRAINT "SupplierInvoiceRequest_confirmed_delivery_required"
        CHECK ("emailSubject" IS NULL OR "confirmedDeliveryId" IS NOT DISTINCT FROM "deliveryId");

CREATE FUNCTION "commerce"."preserve_supplier_invoice_origin"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "commerce"."SupplierInvoiceRequest" request
        WHERE request."vendorBillId" = OLD."id"
          AND (
            NEW."supplierPartyId" IS DISTINCT FROM request."supplierPartyId"
            OR NEW."purchaseOrderId" IS DISTINCT FROM request."purchaseOrderId"
          )
    ) THEN
        RAISE EXCEPTION 'A supplier-submitted bill must stay linked to its supplier and purchase order'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "VendorBill_supplier_invoice_origin"
BEFORE UPDATE OF "supplierPartyId", "purchaseOrderId" ON "commerce"."VendorBill"
FOR EACH ROW
WHEN (
    OLD."supplierPartyId" IS DISTINCT FROM NEW."supplierPartyId"
    OR OLD."purchaseOrderId" IS DISTINCT FROM NEW."purchaseOrderId"
)
EXECUTE FUNCTION "commerce"."preserve_supplier_invoice_origin"();
