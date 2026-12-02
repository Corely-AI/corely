CREATE TABLE "commerce"."SupplierInvoiceRequest" (
  "id" UUID NOT NULL,
  "tenantId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "purchaseOrderId" TEXT NOT NULL,
  "supplierPartyId" TEXT NOT NULL,
  "requestedBy" TEXT NOT NULL,
  "recipient" TEXT NOT NULL,
  "deliveryId" UUID NOT NULL,
  "expiresAt" TIMESTAMPTZ(6) NOT NULL,
  "deliveredAt" TIMESTAMPTZ(6),
  "deliveryErrorAt" TIMESTAMPTZ(6),
  "vendorBillId" TEXT,
  CONSTRAINT "SupplierInvoiceRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SupplierInvoiceRequest_purchaseOrderId_fkey"
    FOREIGN KEY ("purchaseOrderId") REFERENCES "commerce"."PurchaseOrder"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SupplierInvoiceRequest_vendorBillId_fkey"
    FOREIGN KEY ("vendorBillId") REFERENCES "commerce"."VendorBill"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "SupplierInvoiceRequest_purchaseOrderId_key"
  ON "commerce"."SupplierInvoiceRequest"("purchaseOrderId");
CREATE UNIQUE INDEX "SupplierInvoiceRequest_vendorBillId_key"
  ON "commerce"."SupplierInvoiceRequest"("vendorBillId");
