ALTER TABLE "billing"."InvoicePayment" ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "InvoicePayment_invoiceId_idempotencyKey_key"
ON "billing"."InvoicePayment"("invoiceId", "idempotencyKey");

CREATE TABLE "billing"."InvoiceCreditAdjustment" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "appliedAt" TIMESTAMPTZ(6) NOT NULL,
    "note" TEXT,
    CONSTRAINT "InvoiceCreditAdjustment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InvoiceCreditAdjustment_amount_positive" CHECK ("amountCents" > 0),
    CONSTRAINT "InvoiceCreditAdjustment_invoiceId_fkey" FOREIGN KEY ("invoiceId")
      REFERENCES "billing"."Invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "InvoiceCreditAdjustment_workspaceId_reference_key"
ON "billing"."InvoiceCreditAdjustment"("workspaceId", "reference");

CREATE INDEX "InvoiceCreditAdjustment_invoiceId_idx"
ON "billing"."InvoiceCreditAdjustment"("invoiceId");

ALTER TABLE "billing"."InvoiceEmailDelivery" ADD COLUMN "reminderDate" TEXT;

CREATE UNIQUE INDEX "InvoiceEmailDelivery_tenantId_invoiceId_reminderDate_key"
ON "billing"."InvoiceEmailDelivery"("tenantId", "invoiceId", "reminderDate");
