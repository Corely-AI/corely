ALTER TABLE "commerce"."PurchaseOrder"
    ADD COLUMN "workspaceId" TEXT,
    ADD COLUMN "schedulePriceToleranceMinor" INTEGER;

CREATE INDEX "purchase_order_workspace_created_idx"
    ON "commerce"."PurchaseOrder" ("tenantId", "workspaceId", "createdAt");
